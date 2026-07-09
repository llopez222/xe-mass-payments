// This module is intentionally pure — no database import, no filesystem access. Every function
// here takes its inputs as plain arguments and returns plain data, so it can be unit-tested (see
// fx.test.js) without touching the real SQLite file. Callers (server/index.js) fetch accounts
// from db.js and pass them in.

// Mid-market rates expressed as "GBP value of 1 unit of this currency" — the single source of
// truth for every rate, fee and cross-currency figure the API returns. Mirrors src/App.jsx's
// FX_RATES exactly so a rate quoted by the server can never contradict what the UI showed before
// this batch had a backend behind it.
export const FX_RATES   = { GBP: 1, USD: 0.7920, EUR: 0.8457, MXN: 0.0447, BRL: 0.1449 };
export const CCY_SYMBOL = { GBP: "£", USD: "$", EUR: "€", MXN: "MX$", BRL: "R$" };

// The only fee this product charges: a flat margin on the portion of a payment that actually
// converts currency. Direct (matching-currency) payments are always free — see buildSingleFxRows
// and buildSmartFxRows below, where a "direct" row hardcodes fee to 0 regardless of this rate.
// Single named constant so the number shown to users (src/App.jsx mirrors it for display) can
// never drift from the number actually charged.
// Illustrative, not sourced from any real XE pricing sheet — chosen to be a plausible FX margin so
// the "Smart allocation saves fees" comparison has a real, non-zero number to compute against.
export const FEE_RATE = 0.003; // 0.30%

export const money = (ccy, n) => `${CCY_SYMBOL[ccy] || ""}${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const crossRate = (from, to) => FX_RATES[from] / FX_RATES[to];
const nonSameDayCcy = ccy => ccy === "MXN" || ccy === "BRL";

// What each recipient is owed, grouped by currency — built only from rows Validation actually
// resolved as fundable ("ok", or "warn" once confirmed). Excluded/unresolved rows are never funded.
// A first-time beneficiary (beneficiary_status === "new") is held out too, even if otherwise
// clean — it only joins the payable total once someone validates it (see index.js's
// /validate-beneficiary route). Batches with no beneficiary directory concept (e.g. test fixtures
// that don't set this field) are unaffected — anything other than the literal "new" counts as fundable.
export const buildRecipientBreakdown = recipients => {
  const funded = recipients.filter(r => (r.status === "ok" || (r.status === "warn" && r.confirmed)) && r.beneficiary_status !== "new");
  const byCcy = {};
  funded.forEach(r => {
    const amt = parseFloat(String(r.amount).replace(/,/g, "")) || 0;
    if (!byCcy[r.ccy]) byCcy[r.ccy] = { ccy: r.ccy, count: 0, local: 0 };
    byCcy[r.ccy].count += 1;
    byCcy[r.ccy].local += amt;
  });
  return Object.values(byCcy);
};

// Single-account mode: every recipient funds from the one chosen account. A row is "direct"
// (no FX, no fee) only when the recipient's currency matches that account; everything else
// converts at the real cross rate derived from FX_RATES.
export const buildSingleFxRows = (fundingCcy, breakdown) => breakdown.map(r => {
  const direct = r.ccy === fundingCcy;
  const debit  = direct ? r.local : r.local * crossRate(r.ccy, fundingCcy);
  const fee    = direct ? 0 : debit * FEE_RATE;
  const recv   = direct ? r.local : r.local * (1 - FEE_RATE);
  return {
    ccy: r.ccy, count: r.count,
    source: direct ? `${fundingCcy} Account · direct` : `${fundingCcy} Account → converts to ${r.ccy}`,
    local: money(r.ccy, r.local),
    debit: money(fundingCcy, debit),
    rate:  direct ? "—" : crossRate(r.ccy, fundingCcy).toFixed(4),
    fee:   money(fundingCcy, fee),
    recv:  money(r.ccy, recv),
    eta:   nonSameDayCcy(r.ccy) ? "1 business day" : "Same day",
    _debit: debit, _debitCcy: fundingCcy, _fee: fee,
  };
});

// Smart allocation: each owned account (GBP/USD/EUR) pays its own matching currency directly, up
// to its available balance — no conversion, no fee. The fallback account absorbs whatever's left:
// shortfalls from the other two accounts, any currency nobody holds (e.g. MXN, BRL), and — since
// it's the account of last resort — 100% of its own currency, uncapped.
export const buildSmartFxRows = (fallbackCcy, breakdown, accounts) => {
  const rows = [];
  breakdown.forEach(r => {
    if (r.ccy === fallbackCcy) {
      rows.push({
        ccy: r.ccy, count: r.count, source: `${fallbackCcy} Account · direct`,
        local: money(r.ccy, r.local), debit: money(fallbackCcy, r.local), rate: "—", fee: money(fallbackCcy, 0),
        recv: money(r.ccy, r.local), eta: nonSameDayCcy(r.ccy) ? "1 business day" : "Same day",
        _debit: r.local, _debitCcy: fallbackCcy, _fee: 0,
      });
      return;
    }
    const ownedAccount = accounts.find(a => a.ccy === r.ccy);
    const balance       = ownedAccount ? ownedAccount.balance : 0;
    const directLocal   = Math.min(r.local, balance);
    const directCount   = directLocal > 0 ? Math.round(r.count * directLocal / r.local) : 0;
    if (directLocal > 0) {
      rows.push({
        ccy: r.ccy, count: directCount, source: `${r.ccy} Account · direct`,
        local: money(r.ccy, directLocal), debit: money(r.ccy, directLocal), rate: "—", fee: money(r.ccy, 0),
        recv: money(r.ccy, directLocal), eta: nonSameDayCcy(r.ccy) ? "1 business day" : "Same day",
        _debit: directLocal, _debitCcy: r.ccy, _fee: 0,
      });
    }
    const remainderLocal = r.local - directLocal;
    if (remainderLocal > 0) {
      const debit = remainderLocal * crossRate(r.ccy, fallbackCcy);
      const fee   = debit * FEE_RATE;
      rows.push({
        ccy: r.ccy, count: r.count - directCount, source: `${fallbackCcy} Account → converts to ${r.ccy}`,
        local: money(r.ccy, remainderLocal), debit: money(fallbackCcy, debit),
        rate: crossRate(r.ccy, fallbackCcy).toFixed(4), fee: money(fallbackCcy, fee),
        recv: money(r.ccy, remainderLocal * (1 - FEE_RATE)), eta: nonSameDayCcy(r.ccy) ? "1 business day" : "Same day",
        _debit: debit, _debitCcy: fallbackCcy, _fee: fee,
      });
    }
  });
  return rows;
};

// Computes the full FX breakdown for a batch from its *current* recipients — used both for the
// live (unlocked) preview shown before submission, and to freeze the final numbers at submit time.
// `accounts` is always passed in by the caller (real balances from db.js in production, fixture
// balances in tests) — this module never reaches into the database itself.
export const computeFx = (batch, recipients, accounts) => {
  const breakdown  = buildRecipientBreakdown(recipients);
  const mode       = batch.funding_mode;
  const fundingCcy = mode === "smart" ? batch.funding_fallback : batch.funding_account;
  const fxRows     = mode === "smart"
    ? buildSmartFxRows(batch.funding_fallback, breakdown, accounts)
    : buildSingleFxRows(batch.funding_account, breakdown);

  const recipientsTotal = fxRows.reduce((s, r) => s + r.count, 0);
  const feeTotal         = fxRows.reduce((s, r) => s + r._fee, 0);
  const debitTotalGBP    = fxRows.reduce((s, r) => s + r._debit * crossRate(r._debitCcy, "GBP"), 0);
  const debitTotalNative = mode === "single" ? fxRows.reduce((s, r) => s + r._debit, 0) : null;

  const amountValue   = mode === "single" ? debitTotalNative : debitTotalGBP;
  const amountCcy      = mode === "single" ? fundingCcy : "GBP";

  // What the badge on the smart-allocation card actually saves — the FX fee this batch pays with
  // matching-currency accounts paying directly, vs. the fee it would have paid funding everything
  // from the fallback account alone (i.e. as if "Single account" had been chosen instead). The
  // single-account hypothetical is also exposed (converted totals + fee) so the UI can render an
  // honest side-by-side comparison instead of just a bare "saves £X" number.
  const singleHypotheticalRows = mode === "smart" ? buildSingleFxRows(batch.funding_fallback, breakdown) : null;
  const singleFeeGBP       = mode === "smart" ? singleHypotheticalRows.reduce((s, r) => s + r._fee, 0) * crossRate(batch.funding_fallback, "GBP") : 0;
  const singleConvertedGBP = mode === "smart" ? singleHypotheticalRows.filter(r => r._fee > 0).reduce((s, r) => s + r._debit, 0) * crossRate(batch.funding_fallback, "GBP") : 0;
  const smartFeeGBP        = mode === "smart" ? feeTotal * crossRate(fundingCcy, "GBP") : 0;
  const smartConvertedGBP  = mode === "smart" ? fxRows.filter(r => r._fee > 0).reduce((s, r) => s + r._debit * crossRate(r._debitCcy, "GBP"), 0) : 0;
  const feeSavingsGBP      = mode === "smart" ? singleFeeGBP - smartFeeGBP : 0;

  return {
    mode, fundingCcy, fxRows, recipientBreakdown: breakdown, recipientsTotal, feeTotal, feeSavingsGBP,
    debitTotalGBP, debitTotalNative,
    singleFeeGBP, singleConvertedGBP, smartFeeGBP, smartConvertedGBP,
    amountDisplay: money(amountCcy, amountValue),
    feeDisplay: money(fundingCcy, feeTotal),
  };
};

// Per-recipient debit — used by executeBatch (server/index.js) to know exactly how much to credit
// back to which account when a specific payment bounces after execution. The aggregate fxRows
// above are grouped by currency/source, not by recipient, but the underlying math is linear (fee
// and conversion are both a flat rate on the amount), so a single recipient's share is exact, not
// an approximation — except for the one edge case noted below.
export const computeRecipientDebit = (recipient, batch, accounts) => {
  const amt = parseFloat(String(recipient.amount).replace(/,/g, "")) || 0;
  if (batch.funding_mode === "single") {
    const fundingCcy = batch.funding_account;
    return recipient.ccy === fundingCcy
      ? { debitCcy: fundingCcy, debitAmount: amt }
      : { debitCcy: fundingCcy, debitAmount: amt * crossRate(recipient.ccy, fundingCcy) };
  }
  // Smart mode: matches buildSmartFxRows' common case exactly (an owned account funds its own
  // currency directly, the fallback account converts everything else). Known simplification: if an
  // owned account's balance couldn't cover its whole currency group, buildSmartFxRows splits that
  // group across two sources by count only (no recipient-level assignment exists upstream to
  // consult here) — this always attributes such a recipient to their owned account, which is exact
  // for every batch that doesn't hit that rare shortfall-mid-group edge case.
  const fallbackCcy = batch.funding_fallback;
  if (recipient.ccy === fallbackCcy) return { debitCcy: fallbackCcy, debitAmount: amt };
  const ownedAccount = accounts.find(a => a.ccy === recipient.ccy);
  return ownedAccount
    ? { debitCcy: recipient.ccy, debitAmount: amt }
    : { debitCcy: fallbackCcy, debitAmount: amt * crossRate(recipient.ccy, fallbackCcy) };
};

// Thrown by executeBatch (server/index.js) when an account doesn't hold enough of its own
// currency to cover what this batch would debit from it — a real check against real balances,
// not a cosmetic one.
export class InsufficientFundsError extends Error {
  constructor(shortfalls) {
    const detail = shortfalls.map(s => `${money(s.ccy, s.short)} short in ${s.ccy} Account (needs ${money(s.ccy, s.needed)}, has ${money(s.ccy, s.available)})`).join("; ");
    super(`Insufficient funds: ${detail}`);
    this.shortfalls = shortfalls;
  }
}

// Real balances, checked against what a batch would actually debit per currency — the same
// _debitCcy/_debit figures priced into fxRows. Smart-mode "direct" rows are already capped at the
// balance seen when FX was computed, but that balance can move between submit and approve (another
// batch could execute in between), so this re-checks against whatever's passed in as current.
export const checkSufficientFunds = (fxRows, accounts) => {
  const balanceByCcy = Object.fromEntries(accounts.map(a => [a.ccy, a.balance]));
  const debitByCcy = {};
  fxRows.forEach(r => { debitByCcy[r._debitCcy] = (debitByCcy[r._debitCcy] || 0) + r._debit; });
  return Object.entries(debitByCcy)
    .filter(([ccy, needed]) => needed > (balanceByCcy[ccy] ?? 0) + 1e-6) // epsilon for float rounding
    .map(([ccy, needed]) => ({ ccy, needed, available: balanceByCcy[ccy] ?? 0, short: needed - (balanceByCcy[ccy] ?? 0) }));
};
