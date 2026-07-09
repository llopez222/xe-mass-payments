import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, "data.sqlite");

export const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL;");

db.exec(`
  CREATE TABLE IF NOT EXISTS accounts (
    ccy TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    flag TEXT NOT NULL,
    balance REAL NOT NULL
  );

  CREATE TABLE IF NOT EXISTS batches (
    ref TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    funding_mode TEXT NOT NULL,
    funding_account TEXT NOT NULL,
    funding_fallback TEXT NOT NULL,
    submitted_by TEXT NOT NULL DEFAULT 'James Walker',
    approved_by TEXT,
    created_at TEXT NOT NULL,
    submitted_at TEXT,
    approved_at TEXT,
    expires_at TEXT,
    amount_display TEXT,
    fee_display TEXT,
    amount_gbp_equiv REAL,
    fx_rows_json TEXT
  );

  CREATE TABLE IF NOT EXISTS recipients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_ref TEXT NOT NULL REFERENCES batches(ref),
    row_num INTEGER NOT NULL,
    name TEXT NOT NULL,
    flag TEXT,
    amount TEXT NOT NULL,
    ccy TEXT NOT NULL,
    account TEXT,
    status TEXT NOT NULL DEFAULT 'ok',
    msg TEXT,
    why TEXT,
    fixable INTEGER NOT NULL DEFAULT 0,
    blocks INTEGER NOT NULL DEFAULT 0,
    confirmed INTEGER NOT NULL DEFAULT 0,
    prev_status TEXT,
    beneficiary_status TEXT NOT NULL DEFAULT 'new',
    beneficiary_id INTEGER REFERENCES beneficiaries(id),
    recipient_type TEXT,
    recipient_reference TEXT,
    dest_country TEXT,
    account_holder_name TEXT,
    swift TEXT,
    country TEXT,
    purpose TEXT,
    tax_id TEXT,
    email TEXT,
    notes TEXT,
    payment_method TEXT,
    routing_code_type TEXT,
    routing_code TEXT,
    -- Mandatory per XE's real mass-payment file spec (fields 03 & 29) but absent from the original
    -- field set here — every recipient needs a settlement date and a statement of which side of the
    -- FX conversion is fixed (the amount paid out vs. the amount debited).
    payment_date TEXT,
    amount_type TEXT,
    -- A deliberately trimmed slice of the rest of the spec's optional/conditional fields — captured
    -- for your records and passed through to bank instructions when present, same as purpose/notes
    -- above. Address and bank address are each one free-text column rather than split into
    -- line1/line2/city/state/postcode, and there's no intermediary/correspondent-bank block — see
    -- the comment on CSV_TEMPLATE in src/App.jsx for why (nothing validates those sub-parts
    -- separately, and a correspondent bank only matters for a narrow set of corridors).
    settlement_currency TEXT,
    address TEXT,
    bank_name TEXT,
    bank_address TEXT,
    -- Set only once a batch actually executes (see executeBatch in index.js) — 'sent' or 'failed',
    -- with the reason/why/retry fields populated only for the latter. null the whole time before that.
    execution_status TEXT,
    execution_reason TEXT,
    execution_why TEXT,
    execution_required TEXT,
    execution_can_retry INTEGER,
    -- Set only once a removed (execution_status='removed') payment is actually closed out —
    -- 'paid_spot' or 'external'. null means it's still sitting in the cross-batch Needs Attention queue.
    resolution TEXT,
    -- Only set when resolution='followup_batch' — the ref of the new draft batch it was bundled into.
    resolution_detail TEXT
  );

  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_ref TEXT NOT NULL REFERENCES batches(ref),
    ts TEXT NOT NULL,
    event TEXT NOT NULL,
    who TEXT NOT NULL
  );

  -- A beneficiary is "known" the first time it's validated (see validateBeneficiary in index.js);
  -- every upload after that matches recipients against this table instead of trusting the CSV
  -- blindly. match_key is name+account normalized — see beneficiaryKey() below.
  CREATE TABLE IF NOT EXISTS beneficiaries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_key TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    account TEXT NOT NULL,
    ccy TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'validated',
    created_at TEXT NOT NULL,
    last_paid_at TEXT
  );
`);

// Seed the three currency accounts this business actually holds — same balances the frontend
// used to hardcode, now the one real source of truth debits are taken against.
const accountCount = db.prepare("SELECT COUNT(*) AS n FROM accounts").get().n;
if (accountCount === 0) {
  const insert = db.prepare("INSERT INTO accounts (ccy, name, flag, balance) VALUES (?, ?, ?, ?)");
  insert.run("GBP", "GBP Account", "🇬🇧", 19085.41);
  insert.run("USD", "USD Account", "🇺🇸", 94848.97);
  insert.run("EUR", "EUR Account", "🇪🇺", 50000.00);
}

export const APPROVAL_LIMIT_GBP = 10000;
export const getAccounts = () => db.prepare("SELECT ccy, name, flag, balance FROM accounts ORDER BY ccy").all();

// Normalizes a recipient's identity to the same key regardless of whitespace/case, so "Wei Huang"
// paid to "GB29 NWBK..." matches whether the next CSV writes the IBAN with or without spaces.
export const beneficiaryKey = (name, account) =>
  `${name.trim().toLowerCase()}|${account.replace(/\s/g, "").toUpperCase()}`;
