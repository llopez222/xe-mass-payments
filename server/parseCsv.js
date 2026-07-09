// Real CSV parsing + validation — this is what actually reads the uploaded file. No fabricated
// rows: whatever comes out of Validation is whatever was in the file, checked against the same
// rules the UI used to only pretend to run (IBAN shape, corridor minimums, duplicates).

const parseCsvText = text => {
  const rows = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; }
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some(f => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); if (row.some(f => f.trim() !== "")) rows.push(row); }
  return rows;
};

// Recognized synonyms for each field XE actually needs — mirrors the confidence-detection idea
// the frontend's column-mapping screen already showed, now backed by a real header row.
//
// This used to be 4 separate per-payment-type templates (payroll/suppliers/contractors/
// marketplace). They're consolidated into one generic set of fields — the old type-specific
// columns (employee_id, invoice_number, contract_reference, marketplace_order_id,
// payout_reason...) collapse into the same couple of generic fields below (recipientReference,
// purpose) since the server never actually branched on which template you'd downloaded — it only
// ever read these fields. (payment_type, row_id and a free-text reference field were tried and
// dropped — no logic needed them and they just added noise to the format guide.)
const FIELD_SYNONYMS = {
  name:         ["recipient_name", "name", "company_name", "contact_name", "payee_name", "employee_name", "contractor_name"],
  recipientType:["recipient_type"],
  recipientReference: ["recipient_reference", "employee_id", "contractor_id", "payee_id", "seller_id", "supplier_id"],
  amount:       ["amount", "target_amount"],
  currency:     ["currency", "target_currency", "ccy"],
  destCountry:  ["destination_country", "recipient_country"],
  accountHolderName: ["account_holder_name", "account_holder"],
  account:      ["account_number_or_iban", "account", "iban", "account_number"],
  paymentMethod:  ["payment_method"],
  routingCodeType:["routing_code_type"],
  routingCode:    ["routing_code"],
  swift:        ["swift_bic", "swift", "bic"],
  country:      ["bank_country", "country"],
  purpose:      ["purpose_of_payment", "purpose", "payout_reason"],
  taxId:        ["tax_id"],
  email:        ["recipient_email", "email"],
  notes:        ["notes", "internal_note"],
  paymentDate:  ["target_payment_date", "payment_date"],
  amountType:   ["amount_type"],
  settlementCurrency: ["settlement_currency"],
  // Address fields are each one free-text column (not split into line1/line2/city/state/postcode)
  // and there's no intermediary/correspondent-bank block — see CSV_TEMPLATE's comment in
  // src/App.jsx for why: nothing validates those sub-parts separately, and a correspondent bank
  // only matters for a narrow set of corridors, so this format favors the columns most files
  // actually need over exhaustive spec-parity.
  address:      ["recipient_address", "address"],
  bankName:     ["recipient_bank_name", "bank_name"],
  bankAddress:  ["recipient_bank_address", "bank_address"],
};

// payment_method is optional — when a file doesn't specify one, none of this runs and the row is
// judged the same way it always was. When it IS specified, it's a promise about which rail this
// payment travels on, and that promise gets checked for real, not just recorded as a label:
//   sepa       → account must actually be IBAN-shaped (SEPA only routes to IBANs)
//   swift      → swift_bic must be present and match real SWIFT/BIC format (8 or 11 chars)
//   ach        → routing_code_type must be "aba" and routing_code must pass the real ABA checksum
//   local_bank → routing_code_type must be one we recognize, and routing_code must match its format
const IBAN_FULL_REGEX  = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/; // 15–34 chars total, matches real IBAN length bounds
const SWIFT_BIC_REGEX  = /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/; // 8 (primary) or 11 (with branch) chars

// The actual formula banks use to catch a mistyped ABA routing number before it reaches the Fed —
// weights 3/7/1 applied to each group of 3 digits, valid iff the weighted sum is divisible by 10.
const isValidAba = code => {
  const d = code.split("").map(Number);
  const sum = 3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + 1 * (d[2] + d[5] + d[8]);
  return sum % 10 === 0;
};

const ROUTING_FORMATS = {
  sort_code: { regex: /^\d{6}$/,  label: "a 6-digit UK sort code" },
  clabe:     { regex: /^\d{18}$/, label: "an 18-digit Mexican CLABE" },
  aba:       { regex: /^\d{9}$/,  label: "a 9-digit US ABA routing number", checksum: isValidAba,
               checksumFail: "fails the standard ABA checksum — likely a typo" },
};

// Returns null when the method's requirements are satisfied (or the method is unrecognized-but-
// blank, handled by the caller), or { msg, why } describing exactly what's missing/malformed.
const validatePaymentMethod = (method, { account, swift, routingCodeType, routingCode }) => {
  // "other" is an explicit escape hatch — for rails we don't have a real format check for (cash
  // pickup, crypto, whatever). It's not blank (that would mean "no rail specified at all"); it
  // says "I know which rail this is, this app just can't validate it automatically."
  if (method === "other") return null;
  if (method === "sepa") {
    if (!IBAN_FULL_REGEX.test(account.replace(/\s/g, "").toUpperCase())) {
      return {
        msg: "SEPA payments require a valid IBAN in Account / IBAN",
        why: "payment_method is \"sepa\" but the account doesn't match IBAN format — SEPA only routes to IBANs.",
      };
    }
    return null;
  }
  if (method === "swift") {
    if (!swift || !SWIFT_BIC_REGEX.test(swift.replace(/\s/g, "").toUpperCase())) {
      return {
        msg: "SWIFT payments require a valid SWIFT/BIC code",
        why: "payment_method is \"swift\" but swift_bic is missing or isn't 8 or 11 characters in the right format.",
      };
    }
    return null;
  }
  if (method === "ach") {
    if (routingCodeType && routingCodeType !== "aba") {
      return {
        msg: `ACH payments require routing_code_type "aba", got "${routingCodeType}"`,
        why: "ACH is the US domestic rail — it only routes using an ABA routing number.",
      };
    }
    if (!routingCode || !ROUTING_FORMATS.aba.regex.test(routingCode)) {
      return {
        msg: "ACH payments require a 9-digit ABA routing_code",
        why: "payment_method is \"ach\" but routing_code is missing or isn't 9 digits.",
      };
    }
    if (!isValidAba(routingCode)) {
      return {
        msg: `Invalid ABA routing number "${routingCode}" — ${ROUTING_FORMATS.aba.checksumFail}`,
        why: "This routing number doesn't pass the checksum banks use to catch typos before a payment is sent to the wrong institution.",
      };
    }
    return null;
  }
  if (method === "local_bank") {
    const fmt = ROUTING_FORMATS[routingCodeType];
    if (!fmt) {
      return {
        msg: `local_bank payments require a recognized routing_code_type (${Object.keys(ROUTING_FORMATS).join(", ")})`,
        why: "We need to know which local rail this routing code belongs to before we can validate or route it.",
      };
    }
    if (!routingCode || !fmt.regex.test(routingCode)) {
      return {
        msg: `Invalid ${routingCodeType} "${routingCode || ""}" — expected ${fmt.label}`,
        why: "This routing code doesn't match the expected format for this rail — the bank will reject it.",
      };
    }
    if (fmt.checksum && !fmt.checksum(routingCode)) {
      return {
        msg: `Invalid ${routingCodeType} "${routingCode}" — ${fmt.checksumFail}`,
        why: "This routing number doesn't pass its standard checksum, likely a typo.",
      };
    }
    return null;
  }
  return {
    msg: `Unrecognized payment_method "${method}"`,
    why: `Expected one of: sepa, local_bank, swift, ach, other. Use "other" if this rail isn't one of these and doesn't need format-checking.`,
  };
};

const COUNTRY_FLAG = {
  ES: "🇪🇸", GB: "🇬🇧", US: "🇺🇸", MX: "🇲🇽", CN: "🇨🇳", FR: "🇫🇷", BR: "🇧🇷",
  DE: "🇩🇪", IT: "🇮🇹", NL: "🇳🇱", CA: "🇨🇦", AU: "🇦🇺", IE: "🇮🇪", PT: "🇵🇹",
};
const CCY_FALLBACK_FLAG = { GBP: "🇬🇧", USD: "🇺🇸", EUR: "🇪🇺", MXN: "🇲🇽", BRL: "🇧🇷" };

const detectMapping = header => {
  const norm = h => h.trim().toLowerCase().replace(/[^a-z0-9]/g, "_");
  const normalized = header.map(norm);
  const mapping = {};
  for (const [field, synonyms] of Object.entries(FIELD_SYNONYMS)) {
    const idx = normalized.findIndex(h => synonyms.includes(h));
    if (idx !== -1) mapping[field] = idx;
  }
  return mapping;
};

const looksLikeIban = account => /^[A-Z]{2}\d{2}/.test(account.replace(/\s/g, ""));

// Target Payment Date (field 03) is YYYYMMDD in the real file spec. It's genuinely mandatory there,
// but nothing in this demo actually schedules payments for a future date — every batch executes as
// soon as it's approved. So a blank date isn't treated as an error (it just means "as soon as
// possible", which is the only thing this app can do anyway); a date that IS given gets held to the
// real format, since garbled input there is a data-quality problem the same way a garbled IBAN is.
const isValidYyyymmdd = s => {
  if (!/^\d{8}$/.test(s)) return false;
  const y = +s.slice(0, 4), m = +s.slice(4, 6), d = +s.slice(6, 8);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
const formatYyyymmdd = s => `${s.slice(6, 8)} ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][+s.slice(4,6)-1]} ${s.slice(0, 4)}`;

// Amount Type (field 29): 1 = fixed payment amount (recipient receives exactly `amount`), 2 = fixed
// settlement amount (exactly `amount` is debited/converted, recipient gets whatever that converts
// to). This demo's FX engine only ever computes the first way — every quote and rate lock treats
// `amount` as what the recipient receives — so amount_type is captured and format-checked for real,
// but "2" is only a label here, not a different calculation. Blank defaults to "1", which is exactly
// today's behavior, so leaving it out changes nothing.
const AMOUNT_TYPE_LABELS = { "1": "Fixed payment amount", "2": "Fixed settlement amount" };

// Normalizes + validates one recipient's fields — every rule a fresh CSV upload applies (missing
// fields, amount format, payment_method/routing, IBAN shape, BRL minimum, account-holder mismatch)
// lives here exactly once. Shared by parseAndValidateCsv (bulk, from raw CSV columns) AND by
// server/index.js's row-edit endpoint (from a PATCH body) — so fixing a field via the Validation
// screen is checked against the real rule, never just trusted and stamped "ok".
export const validateRecipientFields = fields => {
  const name        = (fields.name ?? "").trim();
  const recipientType = (fields.recipientType ?? "").trim().toLowerCase();
  const recipientReference = (fields.recipientReference ?? "").trim();
  const amountRaw    = (fields.amount ?? "").toString().trim();
  const currency     = (fields.currency ?? "").trim().toUpperCase();
  const country      = (fields.country ?? "").trim().toUpperCase();
  const destCountryRaw = (fields.destCountry ?? "").trim().toUpperCase();
  const destCountry  = destCountryRaw || country; // defaults to the bank's country when not given separately
  const accountHolderName = (fields.accountHolderName ?? "").trim();
  const account      = (fields.account ?? "").trim();
  const paymentMethod   = (fields.paymentMethod ?? "").trim().toLowerCase();
  const routingCodeType = (fields.routingCodeType ?? "").trim().toLowerCase();
  const routingCode     = (fields.routingCode ?? "").trim().replace(/\s/g, "");
  const swift        = (fields.swift ?? "").trim();
  const purpose      = (fields.purpose ?? "").trim();
  const taxId        = (fields.taxId ?? "").trim();
  const email        = (fields.email ?? "").trim();
  const notes        = (fields.notes ?? "").trim();
  const paymentDateRaw = (fields.paymentDate ?? "").trim();
  const amountTypeRaw  = (fields.amountType ?? "").trim();
  const settlementCurrency = (fields.settlementCurrency ?? "").trim().toUpperCase();
  const address       = (fields.address ?? "").trim();
  const bankName      = (fields.bankName ?? "").trim();
  const bankAddress   = (fields.bankAddress ?? "").trim();
  const amountNum = parseFloat(amountRaw.replace(/,/g, ""));
  const amount = isFinite(amountNum) ? amountNum.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : amountRaw;
  const flag = COUNTRY_FLAG[country] || CCY_FALLBACK_FLAG[currency] || "🌐";

  let status = "ok", msg, why, fixable = false, blocks = false;
  const methodIssue = paymentMethod ? validatePaymentMethod(paymentMethod, { account, swift, routingCodeType, routingCode }) : null;

  if (!name || !amountRaw || !currency || !account) {
    status = "error"; blocks = true;
    msg = "Missing required field(s)";
    why = "Recipient name, amount, currency and account are all required to route a payment.";
  } else if (!isFinite(amountNum) || amountNum <= 0) {
    status = "error"; blocks = true;
    msg = `Invalid amount "${amountRaw}"`;
    why = "Amount must be a positive number.";
  } else if (methodIssue) {
    status = "error"; blocks = true;
    msg = methodIssue.msg; why = methodIssue.why;
  } else if (looksLikeIban(account) && account.replace(/\s/g, "").length < 15) {
    status = "error"; blocks = true; fixable = true;
    msg = `Invalid IBAN — ${account.replace(/\s/g, "").length} chars found, at least 15 required`;
    why = "We can't route funds to an IBAN that fails format checks — the bank will reject it.";
  } else if (currency === "BRL" && amountNum < 1000) {
    status = "warn"; blocks = false;
    msg = "Amount below corridor minimum (R$1,000)";
    why = "Brazil's payment corridor rejects transfers under R$1,000 — this one may bounce back after execution.";
  } else if (accountHolderName && accountHolderName.toLowerCase() !== name.toLowerCase()) {
    status = "warn"; blocks = false;
    msg = `Account holder "${accountHolderName}" doesn't match recipient "${name}"`;
    why = "This can be legitimate (e.g. a business account under an owner's name), but it's also a common fraud pattern — confirm before paying.";
  } else if (paymentDateRaw && !isValidYyyymmdd(paymentDateRaw)) {
    status = "error"; blocks = true;
    msg = `Invalid target payment date "${paymentDateRaw}"`;
    why = "Expected YYYYMMDD (e.g. 20260715) representing a real calendar date.";
  } else if (amountTypeRaw && !AMOUNT_TYPE_LABELS[amountTypeRaw]) {
    status = "error"; blocks = true;
    msg = `Invalid amount type "${amountTypeRaw}"`;
    why = 'Expected 1 (fixed payment amount — recipient receives exactly this much) or 2 (fixed settlement amount — exactly this much is debited).';
  }

  return {
    name, flag, amount, ccy: currency, account, status, msg, why, fixable, blocks,
    recipient_type: recipientType || null, recipient_reference: recipientReference || null,
    dest_country: destCountry || null, account_holder_name: accountHolderName || null,
    swift: swift || null, country: country || null, purpose: purpose || null, tax_id: taxId || null,
    email: email || null, notes: notes || null, payment_method: paymentMethod || null,
    routing_code_type: routingCodeType || null, routing_code: routingCode || null,
    payment_date: paymentDateRaw || null,
    payment_date_display: isValidYyyymmdd(paymentDateRaw) ? formatYyyymmdd(paymentDateRaw) : null,
    amount_type: amountTypeRaw || null,
    amount_type_display: AMOUNT_TYPE_LABELS[amountTypeRaw] || null,
    settlement_currency: settlementCurrency || null,
    address: address || null,
    bank_name: bankName || null,
    bank_address: bankAddress || null,
  };
};

// Matches XE's own published Mass Payments limit ("up to 250 payments per request" —
// xe.com/business/mass-payments), not a made-up round number. XE's marketing is actually
// inconsistent across pages (their Batch Payments page instead says "hundreds or thousands of
// recipients"), so this is a judgment call to anchor on the more specific, more official-sounding
// claim rather than the vaguer one. There's no auto-split into multiple batches — a file over this
// is rejected outright, same as the 5MB multer limit, and the user is told to split it themselves.
export const MAX_RECIPIENTS_PER_FILE = 250;

export const parseAndValidateCsv = text => {
  const rows = parseCsvText(text);
  if (rows.length < 2) return { header: [], mapping: {}, recipients: [] };
  const [header, ...dataRows] = rows;
  const mapping = detectMapping(header);

  const seen = new Map(); // "name|amount|account" -> first row_num seen
  const recipients = dataRows.map((cols, i) => {
    const rowNum = i + 1;
    const result = validateRecipientFields({
      name: cols[mapping.name], recipientType: cols[mapping.recipientType], recipientReference: cols[mapping.recipientReference],
      amount: cols[mapping.amount], currency: cols[mapping.currency], country: cols[mapping.country], destCountry: cols[mapping.destCountry],
      accountHolderName: cols[mapping.accountHolderName], account: cols[mapping.account], paymentMethod: cols[mapping.paymentMethod],
      routingCodeType: cols[mapping.routingCodeType], routingCode: cols[mapping.routingCode], swift: cols[mapping.swift],
      purpose: cols[mapping.purpose], taxId: cols[mapping.taxId], email: cols[mapping.email], notes: cols[mapping.notes],
      paymentDate: cols[mapping.paymentDate], amountType: cols[mapping.amountType], settlementCurrency: cols[mapping.settlementCurrency],
      address: cols[mapping.address], bankName: cols[mapping.bankName], bankAddress: cols[mapping.bankAddress],
    });

    if (result.status !== "error") {
      const dupeKey = `${result.name.toLowerCase()}|${result.amount}|${result.account.toLowerCase()}`;
      if (seen.has(dupeKey)) {
        result.status = "error"; result.blocks = true;
        result.msg = `Duplicate of row ${seen.get(dupeKey)} — same recipient, amount & account`;
        result.why = "Submitting both risks paying this recipient twice for the same invoice.";
      } else {
        seen.set(dupeKey, rowNum);
      }
    }

    return { row_num: rowNum, ...result };
  });

  return { header, mapping, recipients };
};

// Re-validates a batch's current recipients from scratch — used after any row-level edit or
// delete, not just at upload time. Excluded rows are left untouched (that status is an explicit
// user override, not a validation outcome); everything else is re-checked against the real rules
// AND re-scanned for duplicates, so removing or fixing one half of a duplicate pair correctly
// clears the other, and an edit that creates a new collision gets caught the same way upload would.
// `confirmed` survives only if the warning is the exact one already confirmed — a genuinely new
// warning needs fresh acknowledgment.
export const revalidateRecipients = recipients => {
  const seen = new Map();
  return recipients.map(r => {
    if (r.status === "excluded") return r;
    const result = validateRecipientFields({
      name: r.name, recipientType: r.recipient_type, recipientReference: r.recipient_reference,
      amount: r.amount, currency: r.ccy, country: r.country, destCountry: r.dest_country,
      accountHolderName: r.account_holder_name, account: r.account, paymentMethod: r.payment_method,
      routingCodeType: r.routing_code_type, routingCode: r.routing_code, swift: r.swift,
      purpose: r.purpose, taxId: r.tax_id, email: r.email, notes: r.notes,
      paymentDate: r.payment_date, amountType: r.amount_type, settlementCurrency: r.settlement_currency,
      address: r.address, bankName: r.bank_name, bankAddress: r.bank_address,
    });

    if (result.status !== "error") {
      const dupeKey = `${result.name.toLowerCase()}|${result.amount}|${result.account.toLowerCase()}`;
      if (seen.has(dupeKey)) {
        result.status = "error"; result.blocks = true;
        result.msg = `Duplicate of row ${seen.get(dupeKey)} — same recipient, amount & account`;
        result.why = "Submitting both risks paying this recipient twice for the same invoice.";
      } else {
        seen.set(dupeKey, r.row_num);
      }
    }

    const confirmed = result.status === "warn" && result.msg === r.msg ? !!r.confirmed : false;
    return { ...r, ...result, confirmed };
  });
};
