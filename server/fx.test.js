import { describe, it, expect } from "vitest";
import {
  FX_RATES, FEE_RATE, money, crossRate,
  buildRecipientBreakdown, buildSingleFxRows, buildSmartFxRows, computeFx,
  checkSufficientFunds, InsufficientFundsError, computeRecipientDebit,
} from "./fx.js";

const accounts = [
  { ccy: "GBP", name: "GBP Account", flag: "🇬🇧", balance: 19085.41 },
  { ccy: "USD", name: "USD Account", flag: "🇺🇸", balance: 94848.97 },
  { ccy: "EUR", name: "EUR Account", flag: "🇪🇺", balance: 50000.00 },
];

const recipient = (ccy, amount, status = "ok", extra = {}) => ({ ccy, amount, status, confirmed: false, ...extra });

describe("money", () => {
  it("formats with the right symbol and two decimals", () => {
    expect(money("GBP", 1234.5)).toBe("£1,234.50");
    expect(money("USD", 0)).toBe("$0.00");
    expect(money("EUR", 999999.999)).toBe("€1,000,000.00");
  });
  it("falls back to no symbol for an unknown currency", () => {
    expect(money("XYZ", 10)).toBe("10.00");
  });
});

describe("crossRate", () => {
  it("is 1 for the same currency", () => {
    expect(crossRate("GBP", "GBP")).toBe(1);
  });
  it("is the exact inverse in both directions", () => {
    const gbpToUsd = crossRate("GBP", "USD");
    const usdToGbp = crossRate("USD", "GBP");
    expect(gbpToUsd * usdToGbp).toBeCloseTo(1, 10);
  });
  it("matches the published mid-market GBP/USD rate", () => {
    // FX_RATES.USD is "GBP value of 1 USD" — 1/that is "USD per 1 GBP".
    expect(crossRate("GBP", "USD")).toBeCloseTo(1 / FX_RATES.USD, 10);
  });
});

describe("buildRecipientBreakdown", () => {
  it("groups funded rows by currency and sums their amounts", () => {
    const rows = [
      recipient("EUR", "2,500.00"),
      recipient("EUR", "3,450.00"),
      recipient("USD", "4,100.00"),
    ];
    const breakdown = buildRecipientBreakdown(rows);
    const eur = breakdown.find(b => b.ccy === "EUR");
    const usd = breakdown.find(b => b.ccy === "USD");
    expect(eur).toEqual({ ccy: "EUR", count: 2, local: 5950 });
    expect(usd).toEqual({ ccy: "USD", count: 1, local: 4100 });
  });

  it("excludes error rows, excluded rows, and unconfirmed warnings", () => {
    const rows = [
      recipient("GBP", "1,000.00", "ok"),
      recipient("GBP", "2,000.00", "error"),
      recipient("GBP", "3,000.00", "excluded"),
      recipient("GBP", "4,000.00", "warn", { confirmed: false }),
    ];
    const breakdown = buildRecipientBreakdown(rows);
    expect(breakdown).toEqual([{ ccy: "GBP", count: 1, local: 1000 }]);
  });

  it("includes a warning row once it's confirmed", () => {
    const rows = [recipient("BRL", "950.00", "warn", { confirmed: true })];
    expect(buildRecipientBreakdown(rows)).toEqual([{ ccy: "BRL", count: 1, local: 950 }]);
  });

  it("returns an empty array when nothing is fundable", () => {
    expect(buildRecipientBreakdown([recipient("GBP", "100.00", "error")])).toEqual([]);
  });

  it("excludes an otherwise-clean row whose beneficiary is unvalidated ('new')", () => {
    const rows = [
      recipient("GBP", "1,000.00", "ok", { beneficiary_status: "new" }),
      recipient("GBP", "2,000.00", "ok", { beneficiary_status: "matched" }),
    ];
    expect(buildRecipientBreakdown(rows)).toEqual([{ ccy: "GBP", count: 1, local: 2000 }]);
  });

  it("treats a row with no beneficiary_status field as fundable (back-compat with data that predates the beneficiary directory)", () => {
    const rows = [recipient("GBP", "1,000.00", "ok")];
    expect(buildRecipientBreakdown(rows)).toEqual([{ ccy: "GBP", count: 1, local: 1000 }]);
  });
});

describe("buildSingleFxRows", () => {
  const breakdown = [{ ccy: "EUR", count: 2, local: 1000 }, { ccy: "GBP", count: 1, local: 500 }];

  it("marks the matching-currency row as direct with zero fee and full receive amount", () => {
    const rows = buildSingleFxRows("GBP", breakdown);
    const direct = rows.find(r => r.ccy === "GBP");
    expect(direct.source).toContain("direct");
    expect(direct._fee).toBe(0);
    expect(direct.rate).toBe("—");
    expect(direct._debit).toBe(500);
    expect(direct.recv).toBe("£500.00");
  });

  it("charges exactly FEE_RATE on a converting row, priced at the real cross rate", () => {
    const rows = buildSingleFxRows("GBP", breakdown);
    const converts = rows.find(r => r.ccy === "EUR");
    const expectedDebit = 1000 * crossRate("EUR", "GBP");
    expect(converts._debit).toBeCloseTo(expectedDebit, 6);
    expect(converts._fee).toBeCloseTo(expectedDebit * FEE_RATE, 6);
    expect(converts._debitCcy).toBe("GBP");
    expect(converts.rate).toBe(crossRate("EUR", "GBP").toFixed(4));
  });

  it("never applies a fee to a direct row even when funding a non-GBP currency", () => {
    const rows = buildSingleFxRows("EUR", breakdown);
    const direct = rows.find(r => r.ccy === "EUR");
    expect(direct._fee).toBe(0);
  });
});

describe("buildSmartFxRows", () => {
  it("pays the fallback's own currency 100% directly, uncapped by its balance", () => {
    const breakdown = [{ ccy: "GBP", count: 3, local: 999999 }]; // far more than the GBP balance
    const rows = buildSmartFxRows("GBP", breakdown, accounts);
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toContain("direct");
    expect(rows[0]._debit).toBe(999999);
    expect(rows[0]._fee).toBe(0);
  });

  it("caps a non-fallback owned currency's direct portion at its real balance, routing the rest through the fallback", () => {
    // EUR account holds 50,000 exactly; ask for 60,000 of EUR recipients with GBP as fallback.
    const breakdown = [{ ccy: "EUR", count: 10, local: 60000 }];
    const rows = buildSmartFxRows("GBP", breakdown, accounts);
    const direct = rows.find(r => r.source === "EUR Account · direct");
    const converts = rows.find(r => r.source.includes("converts to EUR"));
    expect(direct._debit).toBe(50000);
    expect(direct._fee).toBe(0);
    expect(converts._debit).toBeCloseTo(10000 * crossRate("EUR", "GBP"), 6);
    expect(converts._debitCcy).toBe("GBP");
    expect(direct.count + converts.count).toBe(10);
  });

  it("routes a currency nobody holds (e.g. MXN) entirely through the fallback", () => {
    const breakdown = [{ ccy: "MXN", count: 5, local: 100000 }];
    const rows = buildSmartFxRows("USD", breakdown, accounts);
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("USD Account → converts to MXN");
    expect(rows[0].count).toBe(5);
  });
});

describe("computeFx", () => {
  const recipients = [
    recipient("EUR", "2,500.00"),
    recipient("USD", "4,100.00"),
    recipient("GBP", "2,200.00"),
    recipient("MXN", "3,200.00"),
  ];

  it("computes the same GBP-equivalent total no matter which account funds the batch", () => {
    const totals = ["GBP", "USD", "EUR"].map(ccy =>
      computeFx({ funding_mode: "single", funding_account: ccy, funding_fallback: ccy }, recipients, accounts).debitTotalGBP
    );
    expect(totals[0]).toBeCloseTo(totals[1], 6);
    expect(totals[1]).toBeCloseTo(totals[2], 6);
  });

  it("smart mode's GBP-equivalent total matches single mode's, regardless of fallback choice", () => {
    const single = computeFx({ funding_mode: "single", funding_account: "GBP", funding_fallback: "GBP" }, recipients, accounts);
    const smartGbp = computeFx({ funding_mode: "smart", funding_account: "GBP", funding_fallback: "GBP" }, recipients, accounts);
    const smartUsd = computeFx({ funding_mode: "smart", funding_account: "GBP", funding_fallback: "USD" }, recipients, accounts);
    expect(smartGbp.debitTotalGBP).toBeCloseTo(single.debitTotalGBP, 6);
    expect(smartUsd.debitTotalGBP).toBeCloseTo(single.debitTotalGBP, 6);
  });

  it("charges zero fee on every direct row and a positive fee on every converting row", () => {
    const fx = computeFx({ funding_mode: "single", funding_account: "GBP", funding_fallback: "GBP" }, recipients, accounts);
    fx.fxRows.forEach(row => {
      if (row.source.includes("direct")) expect(row._fee).toBe(0);
      else expect(row._fee).toBeGreaterThan(0);
    });
  });

  it("single-account mode reports the total in the funding currency, not GBP-equivalent", () => {
    const fx = computeFx({ funding_mode: "single", funding_account: "USD", funding_fallback: "USD" }, recipients, accounts);
    expect(fx.amountDisplay.startsWith("$")).toBe(true);
    expect(fx.debitTotalNative).not.toBeNull();
  });

  it("smart mode reports the headline total as a GBP-equivalent consolidation", () => {
    const fx = computeFx({ funding_mode: "smart", funding_account: "GBP", funding_fallback: "USD" }, recipients, accounts);
    expect(fx.amountDisplay.startsWith("£")).toBe(true);
    expect(fx.debitTotalNative).toBeNull();
  });
});

describe("checkSufficientFunds / InsufficientFundsError", () => {
  it("returns no shortfalls when every debited account has enough", () => {
    const fxRows = [{ _debitCcy: "GBP", _debit: 100 }, { _debitCcy: "USD", _debit: 200 }];
    expect(checkSufficientFunds(fxRows, accounts)).toEqual([]);
  });

  it("flags a currency whose total debit exceeds its balance, with the exact shortfall", () => {
    const fxRows = [{ _debitCcy: "GBP", _debit: 30000 }];
    const shortfalls = checkSufficientFunds(fxRows, accounts);
    expect(shortfalls).toHaveLength(1);
    expect(shortfalls[0].ccy).toBe("GBP");
    expect(shortfalls[0].needed).toBe(30000);
    expect(shortfalls[0].available).toBeCloseTo(19085.41, 2);
    expect(shortfalls[0].short).toBeCloseTo(30000 - 19085.41, 2);
  });

  it("sums multiple rows debiting the same currency before comparing to the balance", () => {
    const fxRows = [{ _debitCcy: "GBP", _debit: 10000 }, { _debitCcy: "GBP", _debit: 10000 }];
    const shortfalls = checkSufficientFunds(fxRows, accounts);
    expect(shortfalls[0].needed).toBe(20000);
  });

  it("tolerates float rounding right at the balance (no false positive)", () => {
    const fxRows = [{ _debitCcy: "GBP", _debit: 19085.41 }];
    expect(checkSufficientFunds(fxRows, accounts)).toEqual([]);
  });

  it("can report shortfalls in more than one currency at once", () => {
    const fxRows = [{ _debitCcy: "GBP", _debit: 999999 }, { _debitCcy: "EUR", _debit: 999999 }];
    const shortfalls = checkSufficientFunds(fxRows, accounts);
    expect(shortfalls.map(s => s.ccy).sort()).toEqual(["EUR", "GBP"]);
  });

  it("InsufficientFundsError's message names the currency, amount needed and amount available", () => {
    const err = new InsufficientFundsError([{ ccy: "GBP", needed: 44499, available: 19085.41, short: 25413.59 }]);
    expect(err.message).toContain("GBP Account");
    expect(err.message).toContain("£44,499.00");
    expect(err.message).toContain("£19,085.41");
  });
});

// Used by executeBatch (server/index.js) to credit back the exact right amount, to the exact right
// account, when one specific payment in a batch bounces after execution.
describe("computeRecipientDebit", () => {
  it("single mode, matching currency: debits the account in the recipient's own currency, no conversion", () => {
    const { debitCcy, debitAmount } = computeRecipientDebit(
      { ccy: "GBP", amount: "600.00" }, { funding_mode: "single", funding_account: "GBP", funding_fallback: "GBP" }, accounts
    );
    expect(debitCcy).toBe("GBP");
    expect(debitAmount).toBe(600);
  });

  it("single mode, converting: debits the funding account at the real cross rate", () => {
    const { debitCcy, debitAmount } = computeRecipientDebit(
      { ccy: "EUR", amount: "450.00" }, { funding_mode: "single", funding_account: "GBP", funding_fallback: "GBP" }, accounts
    );
    expect(debitCcy).toBe("GBP");
    expect(debitAmount).toBeCloseTo(450 * crossRate("EUR", "GBP"), 6);
  });

  it("smart mode, fallback's own currency: debits the fallback directly", () => {
    const { debitCcy, debitAmount } = computeRecipientDebit(
      { ccy: "GBP", amount: "600.00" }, { funding_mode: "smart", funding_account: "GBP", funding_fallback: "GBP" }, accounts
    );
    expect(debitCcy).toBe("GBP");
    expect(debitAmount).toBe(600);
  });

  it("smart mode, an owned non-fallback currency: debits that owned account directly, no conversion", () => {
    const { debitCcy, debitAmount } = computeRecipientDebit(
      { ccy: "EUR", amount: "450.00" }, { funding_mode: "smart", funding_account: "GBP", funding_fallback: "GBP" }, accounts
    );
    expect(debitCcy).toBe("EUR");
    expect(debitAmount).toBe(450);
  });

  it("smart mode, a currency nobody owns: converts through the fallback", () => {
    const { debitCcy, debitAmount } = computeRecipientDebit(
      { ccy: "MXN", amount: "10000.00" }, { funding_mode: "smart", funding_account: "USD", funding_fallback: "USD" }, accounts
    );
    expect(debitCcy).toBe("USD");
    expect(debitAmount).toBeCloseTo(10000 * crossRate("MXN", "USD"), 6);
  });

  it("strips thousands separators from the recipient's amount before computing", () => {
    const { debitAmount } = computeRecipientDebit(
      { ccy: "GBP", amount: "12,345.67" }, { funding_mode: "single", funding_account: "GBP", funding_fallback: "GBP" }, accounts
    );
    expect(debitAmount).toBe(12345.67);
  });
});
