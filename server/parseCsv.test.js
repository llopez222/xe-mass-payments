import { describe, it, expect } from "vitest";
import { parseAndValidateCsv, revalidateRecipients } from "./parseCsv.js";

const csv = (header, ...rows) => [header, ...rows].map(r => r.join(",")).join("\n");

const STANDARD_HEADER = ["name", "amount", "currency", "account", "swift", "country", "purpose", "reference"];

describe("parseAndValidateCsv — header detection", () => {
  it("maps every standard column by exact name", () => {
    const { mapping, header } = parseAndValidateCsv(csv(STANDARD_HEADER, ["Jane Doe", "100.00", "GBP", "GB29NWBK60161331926819", "NWBKGB2L", "GB", "Invoice", "REF-1"]));
    expect(header).toEqual(STANDARD_HEADER);
    // "reference" (the file's trailing column) isn't a recognized field anymore — no logic ever
    // used it, so it's left unmapped like any other extra column the file happens to include.
    expect(mapping).toEqual({ name: 0, amount: 1, currency: 2, account: 3, swift: 4, country: 5, purpose: 6 });
  });

  it("recognizes synonyms like recipient_name / account_number_or_iban / target_amount", () => {
    const synonymHeader = ["recipient_name", "target_amount", "target_currency", "account_number_or_iban", "bank_country"];
    const { mapping } = parseAndValidateCsv(csv(synonymHeader, ["Jane Doe", "100.00", "GBP", "GB29NWBK60161331926819", "GB"]));
    expect(mapping).toEqual({ name: 0, amount: 1, currency: 2, account: 3, country: 4 });
  });

  it("is case- and punctuation-insensitive when matching headers", () => {
    const { mapping } = parseAndValidateCsv(csv(["Recipient Name", "Amount"], ["Jane Doe", "100.00"]));
    expect(mapping.name).toBe(0);
    expect(mapping.amount).toBe(1);
  });

  it("returns no recipients for a header-only file", () => {
    expect(parseAndValidateCsv(csv(STANDARD_HEADER)).recipients).toEqual([]);
  });

  it("returns no recipients for a completely empty file", () => {
    expect(parseAndValidateCsv("").recipients).toEqual([]);
  });
});

describe("parseAndValidateCsv — happy path", () => {
  it("marks a well-formed row as ok with the right fields carried through", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["Jane Doe", "2500", "EUR", "ES9121000418450200051332", "CAIXESBBXXX", "ES", "Consulting", "INV-1"]));
    expect(recipients).toHaveLength(1);
    const r = recipients[0];
    expect(r.status).toBe("ok");
    expect(r.name).toBe("Jane Doe");
    expect(r.amount).toBe("2,500.00");
    expect(r.ccy).toBe("EUR");
    expect(r.flag).toBe("🇪🇸"); // from bank_country=ES
    expect(r.row_num).toBe(1);
  });

  it("falls back to a currency-based flag when the country column is missing or unrecognized", () => {
    const header = ["name", "amount", "currency", "account"];
    const { recipients } = parseAndValidateCsv(csv(header, ["Jane Doe", "100", "USD", "1234567890"]));
    expect(recipients[0].flag).toBe("🇺🇸");
  });

  it("parses quoted fields containing commas correctly", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ['"Doe, Jane"', "100", "GBP", "GB29NWBK60161331926819", "NWBKGB2L", "GB", '"Rent, June"', "REF-1"]));
    expect(recipients[0].name).toBe("Doe, Jane");
  });
});

describe("parseAndValidateCsv — required fields", () => {
  it("flags a row missing the recipient name", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["", "100", "GBP", "GB29NWBK60161331926819", "", "GB", "", "REF-1"]));
    expect(recipients[0].status).toBe("error");
    expect(recipients[0].msg).toMatch(/Missing required field/);
    expect(recipients[0].blocks).toBe(true);
  });

  it("flags a row missing the account", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["Jane Doe", "100", "GBP", "", "", "GB", "", "REF-1"]));
    expect(recipients[0].status).toBe("error");
  });
});

describe("parseAndValidateCsv — amount validation", () => {
  it("rejects a non-numeric amount", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["Jane Doe", "not-a-number", "GBP", "GB29NWBK60161331926819", "", "GB", "", "REF-1"]));
    expect(recipients[0].status).toBe("error");
    expect(recipients[0].msg).toMatch(/Invalid amount/);
  });

  it("rejects a zero amount", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["Jane Doe", "0", "GBP", "GB29NWBK60161331926819", "", "GB", "", "REF-1"]));
    expect(recipients[0].status).toBe("error");
  });

  it("rejects a negative amount", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["Jane Doe", "-50", "GBP", "GB29NWBK60161331926819", "", "GB", "", "REF-1"]));
    expect(recipients[0].status).toBe("error");
  });

  it("accepts an amount with thousands separators (quoted, as a real CSV export would write it)", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["Jane Doe", '"12,345.67"', "GBP", "GB29NWBK60161331926819", "", "GB", "", "REF-1"]));
    expect(recipients[0].status).toBe("ok");
    expect(recipients[0].amount).toBe("12,345.67");
  });
});

describe("parseAndValidateCsv — IBAN shape", () => {
  it("rejects an IBAN-shaped account that's too short, and marks it fixable", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["John Smith", "1800", "GBP", "GB29NWBK6016", "", "GB", "", "REF-1"]));
    expect(recipients[0].status).toBe("error");
    expect(recipients[0].fixable).toBe(true);
    expect(recipients[0].msg).toMatch(/Invalid IBAN/);
  });

  it("accepts a long-enough IBAN-shaped account", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["John Smith", "1800", "GBP", "GB29NWBK60161331926819", "", "GB", "", "REF-1"]));
    expect(recipients[0].status).toBe("ok");
  });

  it("does not misfire the IBAN check on a non-IBAN local account number", () => {
    // Mexican CLABE / masked account — doesn't start with 2 letters + 2 digits, so it's never
    // treated as a malformed IBAN even though it's short.
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["Carlos López", "3200", "MXN", "646180157048078779", "", "MX", "", "REF-1"]));
    expect(recipients[0].status).toBe("ok");
  });
});

describe("parseAndValidateCsv — corridor minimum", () => {
  it("warns (but doesn't block) a BRL payment under R$1,000", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["Ana Souza", "950", "BRL", "00123456789-0", "", "BR", "", "REF-1"]));
    expect(recipients[0].status).toBe("warn");
    expect(recipients[0].blocks).toBe(false);
  });

  it("does not warn a BRL payment at or above R$1,000", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["Ana Souza", "1000", "BRL", "00123456789-0", "", "BR", "", "REF-1"]));
    expect(recipients[0].status).toBe("ok");
  });

  it("does not apply the BRL minimum to other currencies", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["Jane Doe", "500", "GBP", "GB29NWBK60161331926819", "", "GB", "", "REF-1"]));
    expect(recipients[0].status).toBe("ok");
  });
});

describe("parseAndValidateCsv — duplicate detection", () => {
  it("marks a repeated name+amount+account as a duplicate of the first occurrence", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["Carlos López", "3200", "MXN", "646180157048078779", "", "MX", "", "REF-1"],
      ["Wei Zhang", "4100", "USD", "1234567890", "", "US", "", "REF-2"],
      ["Carlos López", "3200", "MXN", "646180157048078779", "", "MX", "", "REF-3"],
    ));
    expect(recipients[0].status).toBe("ok");
    expect(recipients[1].status).toBe("ok");
    expect(recipients[2].status).toBe("error");
    expect(recipients[2].msg).toBe("Duplicate of row 1 — same recipient, amount & account");
  });

  it("does not flag the same recipient paid a different amount as a duplicate", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["Carlos López", "3200", "MXN", "646180157048078779", "", "MX", "", "REF-1"],
      ["Carlos López", "1500", "MXN", "646180157048078779", "", "MX", "", "REF-2"],
    ));
    expect(recipients[1].status).toBe("ok");
  });

  it("does not let an error row (e.g. bad amount) suppress duplicate detection on a later valid row", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["Carlos López", "not-a-number", "MXN", "646180157048078779", "", "MX", "", "REF-1"],
      ["Carlos López", "3200", "MXN", "646180157048078779", "", "MX", "", "REF-2"],
    ));
    expect(recipients[0].status).toBe("error"); // bad amount, not counted as "seen"
    expect(recipients[1].status).toBe("ok");    // first *valid* occurrence, not a duplicate
  });

});

describe("parseAndValidateCsv — account holder mismatch", () => {
  it("warns when account_holder_name differs from the recipient name", () => {
    const header = [...STANDARD_HEADER, "account_holder_name"];
    const { recipients } = parseAndValidateCsv(csv(header,
      ["Acme Logistics Ltd", "2500", "EUR", "ES9121000418450200051332", "CAIXESBBXXX", "ES", "Invoice", "REF-1", "María García"]));
    expect(recipients[0].status).toBe("warn");
    expect(recipients[0].blocks).toBe(false);
    expect(recipients[0].msg).toMatch(/doesn't match recipient/);
  });

  it("does not warn when account_holder_name matches the recipient name (case-insensitive)", () => {
    const header = [...STANDARD_HEADER, "account_holder_name"];
    const { recipients } = parseAndValidateCsv(csv(header,
      ["Jane Doe", "100", "GBP", "GB29NWBK60161331926819", "NWBKGB2L", "GB", "Invoice", "REF-1", "jane doe"]));
    expect(recipients[0].status).toBe("ok");
  });

  it("does not warn when account_holder_name is not supplied at all", () => {
    const { recipients } = parseAndValidateCsv(csv(STANDARD_HEADER,
      ["Jane Doe", "100", "GBP", "GB29NWBK60161331926819", "NWBKGB2L", "GB", "Invoice", "REF-1"]));
    expect(recipients[0].status).toBe("ok");
  });
});

describe("parseAndValidateCsv — payment_method conditional validation", () => {
  const HEADER = [...STANDARD_HEADER, "payment_method", "routing_code_type", "routing_code"];

  it("does not validate anything when payment_method is left blank", () => {
    const { recipients } = parseAndValidateCsv(csv(HEADER,
      ["Jane Doe", "100", "GBP", "1234567890", "", "GB", "", "REF-1", "", "", ""]));
    expect(recipients[0].status).toBe("ok");
  });

  it("accepts sepa with a valid IBAN", () => {
    const { recipients } = parseAndValidateCsv(csv(HEADER,
      ["Jane Doe", "100", "EUR", "ES9121000418450200051332", "", "ES", "", "REF-1", "sepa", "", ""]));
    expect(recipients[0].status).toBe("ok");
  });

  it("rejects sepa when the account isn't IBAN-shaped", () => {
    const { recipients } = parseAndValidateCsv(csv(HEADER,
      ["Jane Doe", "100", "EUR", "12345", "", "ES", "", "REF-1", "sepa", "", ""]));
    expect(recipients[0].status).toBe("error");
    expect(recipients[0].msg).toMatch(/SEPA payments require a valid IBAN/);
  });

  it("accepts swift with a well-formed 8-character BIC", () => {
    const { recipients } = parseAndValidateCsv(csv(HEADER,
      ["Jane Doe", "100", "GBP", "1234567890", "NWBKGB2L", "GB", "", "REF-1", "swift", "", ""]));
    expect(recipients[0].status).toBe("ok");
  });

  it("rejects swift with a malformed BIC", () => {
    const { recipients } = parseAndValidateCsv(csv(HEADER,
      ["Jane Doe", "100", "GBP", "1234567890", "12345", "GB", "", "REF-1", "swift", "", ""]));
    expect(recipients[0].status).toBe("error");
    expect(recipients[0].msg).toMatch(/valid SWIFT\/BIC code/);
  });

  it("accepts local_bank with a valid 6-digit UK sort code", () => {
    const { recipients } = parseAndValidateCsv(csv(HEADER,
      ["Jane Doe", "100", "GBP", "1234567890", "", "GB", "", "REF-1", "local_bank", "sort_code", "601613"]));
    expect(recipients[0].status).toBe("ok");
  });

  it("rejects local_bank with a sort code of the wrong length", () => {
    const { recipients } = parseAndValidateCsv(csv(HEADER,
      ["Jane Doe", "100", "GBP", "1234567890", "", "GB", "", "REF-1", "local_bank", "sort_code", "60161"]));
    expect(recipients[0].status).toBe("error");
    expect(recipients[0].msg).toMatch(/Invalid sort_code/);
  });

  it("rejects local_bank with an unrecognized routing_code_type", () => {
    const { recipients } = parseAndValidateCsv(csv(HEADER,
      ["Jane Doe", "100", "GBP", "1234567890", "", "GB", "", "REF-1", "local_bank", "swift_code", "601613"]));
    expect(recipients[0].status).toBe("error");
    expect(recipients[0].msg).toMatch(/recognized routing_code_type/);
  });

  it("accepts ach with a checksum-valid ABA routing number", () => {
    const { recipients } = parseAndValidateCsv(csv(HEADER,
      ["Jane Doe", "100", "USD", "1234567890", "", "US", "", "REF-1", "ach", "aba", "026009593"]));
    expect(recipients[0].status).toBe("ok");
  });

  it("rejects ach when the ABA routing number fails the checksum", () => {
    const { recipients } = parseAndValidateCsv(csv(HEADER,
      ["Jane Doe", "100", "USD", "1234567890", "", "US", "", "REF-1", "ach", "aba", "026009594"]));
    expect(recipients[0].status).toBe("error");
    expect(recipients[0].msg).toMatch(/fails the standard ABA checksum/);
  });

  it("rejects ach with no routing_code at all", () => {
    const { recipients } = parseAndValidateCsv(csv(HEADER,
      ["Jane Doe", "100", "USD", "1234567890", "", "US", "", "REF-1", "ach", "aba", ""]));
    expect(recipients[0].status).toBe("error");
    expect(recipients[0].msg).toMatch(/require a 9-digit ABA routing_code/);
  });

  it("rejects ach with a routing_code_type other than aba", () => {
    const { recipients } = parseAndValidateCsv(csv(HEADER,
      ["Jane Doe", "100", "USD", "1234567890", "", "US", "", "REF-1", "ach", "sort_code", "601613"]));
    expect(recipients[0].status).toBe("error");
    expect(recipients[0].msg).toMatch(/require routing_code_type "aba"/);
  });

  it("rejects an unrecognized payment_method value", () => {
    const { recipients } = parseAndValidateCsv(csv(HEADER,
      ["Jane Doe", "100", "USD", "1234567890", "", "US", "", "REF-1", "bitcoin", "", ""]));
    expect(recipients[0].status).toBe("error");
    expect(recipients[0].msg).toMatch(/Unrecognized payment_method/);
  });

  it("accepts \"other\" as an explicit no-format-check escape hatch, unlike blank", () => {
    const { recipients } = parseAndValidateCsv(csv(HEADER,
      ["Jane Doe", "100", "USD", "1234567890", "", "US", "", "REF-1", "other", "", ""]));
    expect(recipients[0].status).toBe("ok");
    expect(recipients[0].payment_method).toBe("other");
  });
});

// revalidateRecipients operates on already-shaped DB rows (not raw CSV columns) — this fixture
// mirrors what getRecipients() in server/index.js returns.
const dbRow = (id, row_num, name, amount, ccy, account, extra = {}) => ({
  id, row_num, name, amount, ccy, account,
  status: "ok", msg: null, why: null, fixable: false, blocks: false, confirmed: false,
  recipient_type: null, recipient_reference: null, dest_country: null, account_holder_name: null,
  swift: null, country: null, purpose: null, tax_id: null, email: null, notes: null,
  payment_method: null, routing_code_type: null, routing_code: null,
  ...extra,
});

describe("revalidateRecipients — used after an edit or delete", () => {
  it("clears a duplicate error when the row it duplicated is no longer in the list (deleted)", () => {
    const rows = [dbRow(2, 2, "Jane Doe", "100.00", "GBP", "GB1", {
      status: "error", blocks: true, msg: "Duplicate of row 1 — same recipient, amount & account",
    })];
    const result = revalidateRecipients(rows);
    expect(result[0].status).toBe("ok");
  });

  it("leaves excluded rows untouched", () => {
    const rows = [dbRow(1, 1, "", "", "", "", { status: "excluded" })];
    const result = revalidateRecipients(rows);
    expect(result[0].status).toBe("excluded");
  });

  it("flags a new duplicate created by editing one row to match another", () => {
    const rows = [
      dbRow(1, 1, "Jane Doe", "100.00", "GBP", "GB1"),
      dbRow(2, 2, "Jane Doe", "100.00", "GBP", "GB1"), // now identical, e.g. after an edit
    ];
    const result = revalidateRecipients(rows);
    expect(result[0].status).toBe("ok");
    expect(result[1].status).toBe("error");
    expect(result[1].msg).toMatch(/Duplicate of row 1/);
  });

  it("preserves confirmed when the warning is unchanged", () => {
    const rows = [dbRow(1, 1, "Ana Souza", "950.00", "BRL", "00123456789-0", {
      status: "warn", msg: "Amount below corridor minimum (R$1,000)", confirmed: true,
    })];
    const result = revalidateRecipients(rows);
    expect(result[0].status).toBe("warn");
    expect(result[0].confirmed).toBe(true);
  });

  it("resets confirmed when the underlying issue no longer applies", () => {
    // amount is now 1500 (e.g. edited above the BRL minimum) but msg/confirmed still reflect the
    // old warning — revalidation should notice the reason is gone and require re-confirmation.
    const rows = [dbRow(1, 1, "Ana Souza", "1500.00", "BRL", "00123456789-0", {
      status: "warn", msg: "Amount below corridor minimum (R$1,000)", confirmed: true,
    })];
    const result = revalidateRecipients(rows);
    expect(result[0].status).toBe("ok");
    expect(result[0].confirmed).toBe(false);
  });
});
