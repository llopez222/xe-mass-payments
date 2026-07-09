import express from "express";
import cors from "cors";
import multer from "multer";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db, APPROVAL_LIMIT_GBP, getAccounts, beneficiaryKey } from "./db.js";
import { parseAndValidateCsv, validateRecipientFields, revalidateRecipients, MAX_RECIPIENTS_PER_FILE } from "./parseCsv.js";
import { computeFx, crossRate, money, checkSufficientFunds, computeRecipientDebit, InsufficientFundsError } from "./fx.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, "..", "dist");

const app = express();
app.use(cors());
app.use(express.json());
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// Serves the built frontend (npm run build → dist/) from this same process, so the deployed app
// is one service, not two — matching src/api.js's relative "/api/..." fetches, which only work
// same-origin. Harmless in local dev too: dist/ just won't exist until you build, and nothing here
// runs before the real /api routes below.
app.use(express.static(distDir));

const timeNow  = () => new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const dateNow  = () => new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
const isoNow   = () => new Date().toISOString();

const genRef = () => {
  const d = new Date();
  const prefix = `XE-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM batches WHERE ref LIKE ?").get(`${prefix}%`);
  return `${prefix}-${String(n + 1).padStart(3, "0")}`;
};

const addAudit = (ref, event, who = "System") =>
  db.prepare("INSERT INTO audit_log (batch_ref, ts, event, who) VALUES (?, ?, ?, ?)").run(ref, timeNow(), event, who);

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// A returned payment isn't a formatting bug in this demo — it's a deliberately rare, real dice
// roll per payment, same as an interbank rail actually behaves (the vast majority of batches
// complete 100%). Each entry mirrors what a receiving bank would actually tell you: what happened,
// why, whether resubmitting as-is would just fail again, and what to actually do about it.
const EXECUTION_FAILURE_RATE = 0.1;
const FAILURE_REASONS = [
  { reason: "Account closed — bank returned payment",
    why: "The receiving bank confirms this account no longer exists — resubmitting with the same details will fail again.",
    required: "Contact the recipient for new bank details", canRetry: false },
  { reason: "Incorrect routing details",
    why: "The routing/sort code doesn't match the account number at the receiving bank — a formatting slip, not a closed account.",
    required: "Correct the routing details and resubmit", canRetry: true },
  { reason: "Beneficiary bank rejected — compliance hold",
    why: "The receiving bank flagged this payment for manual review before crediting it.",
    required: "Contact the recipient's bank, or pay through a different account", canRetry: false },
  { reason: "Payment returned — account holder name mismatch",
    why: "The receiving bank couldn't match the account holder name to the account on file.",
    required: "Confirm the account holder name with the recipient and resubmit", canRetry: true },
];

// A row is only actually payable once it's both validation-clean AND its beneficiary is known —
// a first-time payee sits out of this batch (like an excluded row) until someone validates it.
const isReady = r => (r.status === "ok" || (r.status === "warn" && !!r.confirmed)) && r.beneficiary_status !== "new";

// Looks a recipient up against the beneficiary directory by name+account — only a 'validated'
// match counts, so a beneficiary that was ever rejected doesn't silently start passing again.
const matchBeneficiary = (name, account) =>
  db.prepare("SELECT * FROM beneficiaries WHERE match_key = ? AND status = 'validated'")
    .get(beneficiaryKey(name, account));

const getBatchRow  = ref => db.prepare("SELECT * FROM batches WHERE ref = ?").get(ref);
const getRecipients = ref => db.prepare("SELECT * FROM recipients WHERE batch_ref = ? ORDER BY row_num").all(ref)
  .map(r => ({ ...r, confirmed: !!r.confirmed, fixable: !!r.fixable, blocks: !!r.blocks, execution_can_retry: !!r.execution_can_retry }));
const getAuditRows  = ref => db.prepare("SELECT ts, event, who FROM audit_log WHERE batch_ref = ? ORDER BY id").all(ref)
  .map(a => [a.ts, a.event, a.who]);

const insertRecipientStmt = db.prepare(`
  INSERT INTO recipients (
    batch_ref, row_num, name, flag, amount, ccy, account, status, msg, why, fixable, blocks,
    beneficiary_status, beneficiary_id, recipient_type, recipient_reference,
    dest_country, account_holder_name, swift, country, purpose, tax_id, email, notes,
    payment_method, routing_code_type, routing_code,
    payment_date, amount_type, settlement_currency, address, bank_name, bank_address
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
    ?, ?, ?, ?, ?, ?)
`);

// Shared by /upload and /replace-file — every row is checked against the beneficiary directory
// right here, at insert time, not trusted just because it appeared in the CSV. A match means this
// exact name+account has been validated before; anything else is a brand-new payee. Returns how
// many rows are new, so the caller can log/report it.
const insertRecipients = (ref, recipients) => {
  let newBeneficiaryCount = 0;
  recipients.forEach(r => {
    const match = r.account ? matchBeneficiary(r.name, r.account) : null;
    if (!match) newBeneficiaryCount++;
    insertRecipientStmt.run(
      ref, r.row_num, r.name, r.flag, r.amount, r.ccy, r.account, r.status, r.msg || null, r.why || null,
      r.fixable ? 1 : 0, r.blocks ? 1 : 0, match ? "matched" : "new", match ? match.id : null,
      r.recipient_type, r.recipient_reference, r.dest_country,
      r.account_holder_name, r.swift, r.country, r.purpose, r.tax_id, r.email, r.notes,
      r.payment_method, r.routing_code_type, r.routing_code,
      r.payment_date, r.amount_type, r.settlement_currency, r.address, r.bank_name, r.bank_address
    );
  });
  return newBeneficiaryCount;
};

// Re-scans every non-excluded row of a batch (after an edit, delete or file replacement) and
// persists whatever changed — dedupe and per-row rules are recomputed together so, e.g., excluding
// one half of a duplicate pair correctly clears the other instead of leaving it stuck on a stale message.
const updateRecipientStmt = db.prepare("UPDATE recipients SET status=?, msg=?, why=?, blocks=?, fixable=?, confirmed=? WHERE id=?");
const reconcileBatch = ref => {
  const current = getRecipients(ref);
  const revalidated = revalidateRecipients(current);
  revalidated.forEach(r => {
    const before = current.find(c => c.id === r.id);
    if (before.status !== r.status || before.msg !== r.msg || before.confirmed !== r.confirmed) {
      updateRecipientStmt.run(r.status, r.msg || null, r.why || null, r.blocks ? 1 : 0, r.fixable ? 1 : 0, r.confirmed ? 1 : 0, r.id);
    }
  });
};

// Shapes a DB batch (+ its recipients/audit) into exactly what the existing frontend batch cards
// and BatchDetailScreen already know how to render — same field names as the old hardcoded
// SEED_BATCHES, so nothing downstream needed to change just because the data is now real.
const toClientBatch = (batchRow, { includeRecipients = false } = {}) => {
  const recipients = getRecipients(batchRow.ref);
  const readyCount   = recipients.filter(isReady).length;
  const excludedCount= recipients.filter(r => r.status === "excluded").length;
  const fxRows = batchRow.fx_rows_json ? JSON.parse(batchRow.fx_rows_json) : [];
  // Real per-recipient outcomes from executeBatch, in the exact shape BatchDetailScreen already
  // renders for the pre-seeded demo batches — so a batch you actually run through this backend
  // shows up identically, not as a lesser/different UI.
  const failed = recipients.filter(r => r.execution_status === "failed").map(r => ({
    id: r.id, name: r.name, amount: money(r.ccy, parseFloat(String(r.amount).replace(/,/g, "")) || 0),
    reason: r.execution_reason, why: r.execution_why, required: r.execution_required, canRetry: r.execution_can_retry,
  }));
  const sent = recipients.filter(r => r.execution_status === "sent").map(r => ({
    id: r.id, name: r.name, amount: money(r.ccy, parseFloat(String(r.amount).replace(/,/g, "")) || 0), time: "Just now",
  }));
  // Removed-from-batch payments — still owed, not paid through this batch. Stays in this list
  // (the Hub's cross-batch "Needs attention" queue reads it) until resolution is set.
  const removed = recipients.filter(r => r.execution_status === "removed").map(r => ({
    id: r.id, name: r.name, amount: money(r.ccy, parseFloat(String(r.amount).replace(/,/g, "")) || 0),
    reason: r.execution_reason, resolution: r.resolution || null,
    followupRef: r.resolution === "followup_batch" ? r.resolution_detail : undefined,
  }));
  const out = {
    ref: batchRow.ref,
    date: dateNow(),
    name: batchRow.name,
    type: batchRow.type,
    recip: batchRow.status === "draft" ? readyCount : readyCount,
    excluded: excludedCount,
    amount: batchRow.amount_display || "—",
    fee: batchRow.fee_display || "—",
    status: batchRow.status,
    by: batchRow.submitted_by,
    approvedBy: batchRow.approved_by || undefined,
    expires: batchRow.expires_at || undefined,
    fundingMode: batchRow.funding_mode,
    fundingAccount: batchRow.funding_mode === "single"
      ? `${batchRow.funding_account} Account`
      : `${batchRow.funding_fallback} Account`,
    counts: { sent: sent.length, pending: 0, failed: failed.length },
    failed, sent, removed,
    fxRows,
    audit: getAuditRows(batchRow.ref),
    source: "api",
  };
  if (includeRecipients) out.recipients = recipients;
  return out;
};

// ── Accounts ─────────────────────────────────────────────────────
app.get("/api/accounts", (req, res) => res.json(getAccounts()));

// ── Batches: list + detail ──────────────────────────────────────
app.get("/api/batches", (req, res) => {
  const rows = db.prepare("SELECT * FROM batches ORDER BY created_at DESC").all();
  res.json(rows.map(r => toClientBatch(r)));
});

app.get("/api/batches/:ref", (req, res) => {
  const batchRow = getBatchRow(req.params.ref);
  if (!batchRow) return res.status(404).json({ error: "Batch not found" });
  res.json(toClientBatch(batchRow, { includeRecipients: true }));
});

// ── Upload: real file, real parsing, real validation ────────────
app.post("/api/batches/upload", upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });
  const { batchName, type, fundingMode, fundingAccount, fundingFallback } = req.body;
  const text = req.file.buffer.toString("utf8");
  const { header, mapping, recipients } = parseAndValidateCsv(text);

  if (recipients.length === 0) {
    return res.status(400).json({ error: "No data rows found in file" });
  }
  if (recipients.length > MAX_RECIPIENTS_PER_FILE) {
    return res.status(400).json({ error: `This file has ${recipients.length} rows — up to ${MAX_RECIPIENTS_PER_FILE} recipients are supported per file. Split it into smaller files and upload them as separate batches.` });
  }

  const ref = genRef();
  db.prepare(`
    INSERT INTO batches (ref, name, type, status, funding_mode, funding_account, funding_fallback, created_at)
    VALUES (?, ?, ?, 'draft', ?, ?, ?, ?)
  `).run(ref, batchName || "New batch payment", type || "General", fundingMode || "smart",
         fundingAccount || "GBP", fundingFallback || "GBP", isoNow());

  const newBeneficiaryCount = insertRecipients(ref, recipients);

  addAudit(ref, `Batch uploaded — ${req.file.originalname} (${recipients.length} rows)`, "James Walker");
  addAudit(ref, `Validation complete — ${recipients.filter(isReady).length} ready, ${recipients.filter(r => r.status === "error").length} need attention`);
  if (newBeneficiaryCount > 0) addAudit(ref, `${newBeneficiaryCount} new beneficiary row(s) require validation before they can be paid`);

  res.json({ ref, header, mapping, filename: req.file.originalname, ...toClientBatch(getBatchRow(ref), { includeRecipients: true }) });
});

// Field names PATCH treats as an edit (as opposed to an exclude/restore/confirm action) — anything
// in here re-runs real validation instead of being trusted at face value.
const EDITABLE_FIELDS = [
  "name", "amount", "ccy", "account", "country", "swift", "payment_method", "routing_code_type",
  "routing_code", "account_holder_name", "recipient_type", "recipient_reference", "dest_country",
  "purpose", "tax_id", "email", "notes",
  "payment_date", "amount_type", "settlement_currency", "address", "bank_name", "bank_address",
];

// ── Recipient edits: exclude, restore, confirm a warning, or edit any of its fields ─
// Editing, deleting or replacing a batch's recipients is only allowed while it's still a draft —
// once submitted the FX numbers are locked and the audit trail should reflect what was actually
// approved, not something silently mutated afterward.
app.patch("/api/batches/:ref/recipients/:id", (req, res) => {
  const { ref, id } = req.params;
  const batchRow = getBatchRow(ref);
  if (!batchRow) return res.status(404).json({ error: "Batch not found" });
  if (batchRow.status !== "draft") return res.status(400).json({ error: `Batch is '${batchRow.status}' — recipients can only be edited while it's still a draft` });
  const recipient = db.prepare("SELECT * FROM recipients WHERE id = ? AND batch_ref = ?").get(id, ref);
  if (!recipient) return res.status(404).json({ error: "Recipient not found" });

  const patch = req.body || {};

  if (patch.status === "excluded") {
    db.prepare("UPDATE recipients SET status='excluded', prev_status=? WHERE id=?").run(recipient.status, id);
  } else if (patch.status === "restore") {
    db.prepare("UPDATE recipients SET status=? WHERE id=?").run(recipient.prev_status || "error", id);
  } else if (patch.confirmed !== undefined) {
    db.prepare("UPDATE recipients SET confirmed=? WHERE id=?").run(patch.confirmed ? 1 : 0, id);
  } else if (EDITABLE_FIELDS.some(f => patch[f] !== undefined)) {
    // A field edit — merge onto the current row and re-validate for real, exactly like a fresh
    // upload would (see validateRecipientFields in parseCsv.js). Nothing here just trusts the new
    // value and stamps it "ok".
    const merged = { ...recipient, ...patch };
    const result = validateRecipientFields({
      name: merged.name, recipientType: merged.recipient_type, recipientReference: merged.recipient_reference,
      amount: merged.amount, currency: merged.ccy, country: merged.country, destCountry: merged.dest_country,
      accountHolderName: merged.account_holder_name, account: merged.account, paymentMethod: merged.payment_method,
      routingCodeType: merged.routing_code_type, routingCode: merged.routing_code, swift: merged.swift,
      purpose: merged.purpose, taxId: merged.tax_id, email: merged.email, notes: merged.notes,
      paymentDate: merged.payment_date, amountType: merged.amount_type, settlementCurrency: merged.settlement_currency,
      address: merged.address, bankName: merged.bank_name, bankAddress: merged.bank_address,
    });

    // Editing the name or account can change which beneficiary this row matches — re-check it
    // instead of leaving the stale New/Known flag from before the edit.
    let beneficiaryStatus = recipient.beneficiary_status, beneficiaryId = recipient.beneficiary_id;
    if (patch.name !== undefined || patch.account !== undefined) {
      const match = result.account ? matchBeneficiary(result.name, result.account) : null;
      beneficiaryStatus = match ? "matched" : "new";
      beneficiaryId = match ? match.id : null;
    }

    db.prepare(`
      UPDATE recipients SET name=?, amount=?, ccy=?, account=?, country=?, swift=?, payment_method=?,
        routing_code_type=?, routing_code=?, account_holder_name=?, recipient_type=?, recipient_reference=?,
        dest_country=?, purpose=?, tax_id=?, email=?, notes=?, status=?, msg=?, why=?, fixable=?, blocks=?,
        confirmed=0, beneficiary_status=?, beneficiary_id=?,
        payment_date=?, amount_type=?, settlement_currency=?, address=?, bank_name=?, bank_address=?
      WHERE id=?
    `).run(
      result.name, result.amount, result.ccy, result.account, result.country, result.swift, result.payment_method,
      result.routing_code_type, result.routing_code, result.account_holder_name, result.recipient_type, result.recipient_reference,
      result.dest_country, result.purpose, result.tax_id, result.email, result.notes, result.status, result.msg || null, result.why || null,
      result.fixable ? 1 : 0, result.blocks ? 1 : 0, beneficiaryStatus, beneficiaryId,
      result.payment_date, result.amount_type, result.settlement_currency, result.address, result.bank_name, result.bank_address,
      id
    );
  }

  // Whatever just happened can change the picture for the rest of the batch — e.g. excluding one
  // half of a duplicate pair clears the other, or an edit creates a new collision. Re-scanning the
  // whole batch here (not just this row) is what makes that correct instead of leaving stale state.
  reconcileBatch(ref);

  res.json(getRecipients(ref));
});

// ── Delete: permanently removes a row — distinct from Exclude, which is reversible. No restore.
app.delete("/api/batches/:ref/recipients/:id", (req, res) => {
  const { ref, id } = req.params;
  const batchRow = getBatchRow(ref);
  if (!batchRow) return res.status(404).json({ error: "Batch not found" });
  if (batchRow.status !== "draft") return res.status(400).json({ error: `Batch is '${batchRow.status}' — recipients can only be deleted while it's still a draft` });
  const recipient = db.prepare("SELECT * FROM recipients WHERE id = ? AND batch_ref = ?").get(id, ref);
  if (!recipient) return res.status(404).json({ error: "Recipient not found" });

  db.prepare("DELETE FROM recipients WHERE id = ?").run(id);
  addAudit(ref, `Row deleted — ${recipient.name} (${recipient.amount} ${recipient.ccy})`, "James Walker");

  // Deleting a row can clear the other half of a duplicate pair, same as excluding one does.
  reconcileBatch(ref);

  res.json(getRecipients(ref));
});

// ── Change file: replaces every recipient in a draft batch with a freshly parsed file, without
// losing the batch name/type/funding choices already made — those live on the batches row, untouched.
app.post("/api/batches/:ref/replace-file", upload.single("file"), (req, res) => {
  const { ref } = req.params;
  const batchRow = getBatchRow(ref);
  if (!batchRow) return res.status(404).json({ error: "Batch not found" });
  if (batchRow.status !== "draft") return res.status(400).json({ error: `Batch is '${batchRow.status}' — the file can only be replaced while it's still a draft` });
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });

  const text = req.file.buffer.toString("utf8");
  const { header, mapping, recipients } = parseAndValidateCsv(text);
  if (recipients.length === 0) return res.status(400).json({ error: "No data rows found in file" });
  if (recipients.length > MAX_RECIPIENTS_PER_FILE) {
    return res.status(400).json({ error: `This file has ${recipients.length} rows — up to ${MAX_RECIPIENTS_PER_FILE} recipients are supported per file. Split it into smaller files and upload them as separate batches.` });
  }

  db.prepare("DELETE FROM recipients WHERE batch_ref = ?").run(ref);
  const newBeneficiaryCount = insertRecipients(ref, recipients);

  addAudit(ref, `File replaced — ${req.file.originalname} (${recipients.length} rows)`, "James Walker");
  addAudit(ref, `Validation complete — ${recipients.filter(isReady).length} ready, ${recipients.filter(r => r.status === "error").length} need attention`);
  if (newBeneficiaryCount > 0) addAudit(ref, `${newBeneficiaryCount} new beneficiary row(s) require validation before they can be paid`);

  res.json({ ref, header, mapping, filename: req.file.originalname, ...toClientBatch(getBatchRow(ref), { includeRecipients: true }) });
});

// ── Beneficiary validation: the first payment to a name+account has to clear this before it's
// ever included in a batch's payable total. For this demo the check is auto-approved on click
// (format was already validated in parseCsv) — in production this is where sanctions screening /
// Confirmation-of-Payee / a manual review step would sit before the beneficiary is marked 'validated'.
app.post("/api/batches/:ref/recipients/:id/validate-beneficiary", (req, res) => {
  const { ref, id } = req.params;
  const recipient = db.prepare("SELECT * FROM recipients WHERE id = ? AND batch_ref = ?").get(id, ref);
  if (!recipient) return res.status(404).json({ error: "Recipient not found" });
  if (recipient.status === "error") return res.status(400).json({ error: "Fix this row's validation error before validating the beneficiary" });

  const key = beneficiaryKey(recipient.name, recipient.account);
  let beneficiary = db.prepare("SELECT * FROM beneficiaries WHERE match_key = ?").get(key);
  if (!beneficiary) {
    db.prepare("INSERT INTO beneficiaries (match_key, name, account, ccy, status, created_at) VALUES (?, ?, ?, ?, 'validated', ?)")
      .run(key, recipient.name, recipient.account, recipient.ccy, isoNow());
    beneficiary = db.prepare("SELECT * FROM beneficiaries WHERE match_key = ?").get(key);
  }
  db.prepare("UPDATE recipients SET beneficiary_status='matched', beneficiary_id=? WHERE id=?").run(beneficiary.id, id);
  addAudit(ref, `New beneficiary validated — ${recipient.name} (${recipient.account})`, "James Walker");

  res.json(getRecipients(ref));
});

// ── FX preview: live, unlocked — recomputed from whatever's currently fundable ──
app.get("/api/batches/:ref/fx-preview", (req, res) => {
  const batchRow = getBatchRow(req.params.ref);
  if (!batchRow) return res.status(404).json({ error: "Batch not found" });
  const recipients = getRecipients(req.params.ref);
  const fx = computeFx(batchRow, recipients, getAccounts());
  const excludedCount = recipients.filter(r => r.status === "excluded").length;
  const newBeneficiaryCount = recipients.filter(r => r.beneficiary_status === "new" && r.status !== "excluded").length;
  res.json({ ...fx, excludedCount, newBeneficiaryCount });
});

// ── Submit: freezes the FX numbers, decides auto-approve vs pending_approval ────
app.post("/api/batches/:ref/submit", async (req, res) => {
  const ref = req.params.ref;
  const batchRow = getBatchRow(ref);
  if (!batchRow) return res.status(404).json({ error: "Batch not found" });
  const recipients = getRecipients(ref);
  const openIssues = recipients.filter(r => r.status === "error" || (r.status === "warn" && !r.confirmed));
  if (openIssues.length > 0) return res.status(400).json({ error: "Unresolved rows must be fixed or excluded first" });

  // Recipients excluded during validation never got paid in this batch and would otherwise vanish
  // with no trace — carry them into the same Needs Attention / follow-up-batch pipeline used for
  // post-execution failures, so they can still be bundled into a new batch instead of lost.
  const stillExcluded = recipients.filter(r => r.status === "excluded");
  if (stillExcluded.length > 0) {
    const markCarried = db.prepare("UPDATE recipients SET execution_status='removed', execution_reason=?, execution_why=? WHERE id=?");
    stillExcluded.forEach(r => {
      const amountDisplay = money(r.ccy, parseFloat(String(r.amount).replace(/,/g, "")) || 0);
      markCarried.run(
        "Excluded before submission",
        `${r.name} was excluded during validation and never went out in this batch — ${amountDisplay} was never debited.`,
        r.id
      );
    });
    addAudit(ref, `${stillExcluded.length} excluded recipient${stillExcluded.length > 1 ? "s" : ""} carried to Needs Attention for follow-up`);
  }

  const fx = computeFx(batchRow, recipients, getAccounts());
  const expiresAt = new Date(Date.now() + 4 * 60 * 60 * 1000)
    .toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

  db.prepare(`
    UPDATE batches SET amount_display=?, fee_display=?, amount_gbp_equiv=?, fx_rows_json=?,
      submitted_at=?, expires_at=? WHERE ref=?
  `).run(fx.amountDisplay, fx.feeDisplay, fx.debitTotalGBP, JSON.stringify(fx.fxRows), isoNow(), `Today · ${expiresAt} GMT`, ref);

  addAudit(ref, "Submitted for approval", "James Walker");

  const autoApprove = fx.debitTotalGBP <= APPROVAL_LIMIT_GBP;
  if (autoApprove) {
    try {
      await executeBatch(ref, "System", `Auto-approved — total ${fx.amountDisplay} is under the £${APPROVAL_LIMIT_GBP.toLocaleString()} auto-approval limit`);
    } catch (e) {
      if (!(e instanceof InsufficientFundsError)) throw e;
      // Status is already set to 'insufficient_funds' and the shortfall logged inside
      // executeBatch — nothing else to do here, the batch just surfaces as blocked.
    }
  } else {
    db.prepare("UPDATE batches SET status='pending_approval' WHERE ref=?").run(ref);
  }

  res.json(toClientBatch(getBatchRow(ref), { includeRecipients: true }));
});

// Runs the approve → debit accounts → wait → resolve → complete/partial_failure pipeline. Shared
// by auto-approval (under the threshold), a human Approver's decision (over it), and a retry once
// funds are back. Checks real balances first — if any account this batch would debit is short,
// nothing is debited (all-or-nothing), the batch is parked in "insufficient_funds", and callers
// see why. Async because real settlement isn't instant: after debiting, this genuinely waits (like
// a receiving bank actually processing the payment) before finding out whether it landed.
async function executeBatch(ref, approver, approveNote) {
  const batchRow = getBatchRow(ref);
  const fxRows = JSON.parse(batchRow.fx_rows_json || "[]");
  const recipients = getRecipients(ref);
  const readyRecipients = recipients.filter(isReady);

  const shortfalls = checkSufficientFunds(fxRows, getAccounts());
  if (shortfalls.length > 0) {
    const err = new InsufficientFundsError(shortfalls);
    db.prepare("UPDATE batches SET status='insufficient_funds' WHERE ref=?").run(ref);
    addAudit(ref, `Execution blocked — ${err.message}`, "System");
    throw err;
  }

  db.prepare("UPDATE batches SET status='processing', approved_by=?, approved_at=? WHERE ref=?")
    .run(approver, isoNow(), ref);
  addAudit(ref, approveNote, approver);
  addAudit(ref, `Execution started — ${readyRecipients.length} payments queued`);

  // Debit the full amount up front — a real bank initiates every payment in the batch at once,
  // then finds out which ones actually landed.
  const debitByCcy = {};
  fxRows.forEach(r => { debitByCcy[r._debitCcy] = (debitByCcy[r._debitCcy] || 0) + r._debit; });
  const updateBalance = db.prepare("UPDATE accounts SET balance = balance - ? WHERE ccy = ?");
  Object.entries(debitByCcy).forEach(([ccy, amt]) => updateBalance.run(amt, ccy));

  // The wait itself — interbank settlement window, same reason "Processing" is a real status here
  // and not just a flash between two instant writes.
  await sleep(1500 + Math.random() * 1000);

  const markExecuted = db.prepare(
    "UPDATE recipients SET execution_status=?, execution_reason=?, execution_why=?, execution_required=?, execution_can_retry=? WHERE id=?"
  );
  const creditBackByCcy = {};
  let failedCount = 0;
  const accounts = getAccounts();
  readyRecipients.forEach(r => {
    if (Math.random() < EXECUTION_FAILURE_RATE) {
      failedCount++;
      const pick = FAILURE_REASONS[Math.floor(Math.random() * FAILURE_REASONS.length)];
      const { debitCcy, debitAmount } = computeRecipientDebit(r, batchRow, accounts);
      creditBackByCcy[debitCcy] = (creditBackByCcy[debitCcy] || 0) + debitAmount;
      markExecuted.run("failed", pick.reason, pick.why, pick.required, pick.canRetry ? 1 : 0, r.id);
    } else {
      markExecuted.run("sent", null, null, null, 0, r.id);
    }
  });

  // Credit back whatever was debited for a returned payment — a real bank credits your account
  // when a payment bounces, same as the up-front debit was real.
  const creditBalance = db.prepare("UPDATE accounts SET balance = balance + ? WHERE ccy = ?");
  Object.entries(creditBackByCcy).forEach(([ccy, amt]) => creditBalance.run(amt, ccy));

  const sentCount = readyRecipients.length - failedCount;
  addAudit(ref, `${sentCount} payment${sentCount === 1 ? "" : "s"} sent`);
  if (failedCount > 0) {
    addAudit(ref, `${failedCount} payment${failedCount === 1 ? "" : "s"} returned by receiving banks`);
    Object.entries(creditBackByCcy).forEach(([ccy, amt]) => {
      addAudit(ref, `${money(ccy, amt)} credited back to ${ccy} balance (${failedCount} failed payment${failedCount === 1 ? "" : "s"})`);
    });
    db.prepare("UPDATE batches SET status='partial_failure' WHERE ref=?").run(ref);
    addAudit(ref, "Batch marked partial failure — action required");
  } else {
    db.prepare("UPDATE batches SET status='complete' WHERE ref=?").run(ref);
    addAudit(ref, "Batch completed — 100% success");
  }
}

// ── Approve / reject: the human Approver's decision on a pending_approval batch ──
app.post("/api/batches/:ref/approve", async (req, res) => {
  const ref = req.params.ref;
  const batchRow = getBatchRow(ref);
  if (!batchRow) return res.status(404).json({ error: "Batch not found" });
  if (batchRow.status !== "pending_approval") return res.status(400).json({ error: `Batch is '${batchRow.status}', not awaiting approval` });

  const approver = (req.body && req.body.approver) || "Sarah Chen";
  try {
    await executeBatch(ref, approver, "Approved · FX rates locked");
  } catch (e) {
    if (!(e instanceof InsufficientFundsError)) throw e;
    return res.status(409).json({ error: e.message, insufficientFunds: true, ...toClientBatch(getBatchRow(ref), { includeRecipients: true }) });
  }
  res.json(toClientBatch(getBatchRow(ref), { includeRecipients: true }));
});

// ── Retry: for a batch parked on insufficient_funds once the account's been topped up ──
app.post("/api/batches/:ref/retry-execution", async (req, res) => {
  const ref = req.params.ref;
  const batchRow = getBatchRow(ref);
  if (!batchRow) return res.status(404).json({ error: "Batch not found" });
  if (batchRow.status !== "insufficient_funds") return res.status(400).json({ error: `Batch is '${batchRow.status}', not blocked on funds` });

  const approver = (req.body && req.body.approver) || batchRow.submitted_by;
  try {
    await executeBatch(ref, approver, "Retried — funds now available");
  } catch (e) {
    if (!(e instanceof InsufficientFundsError)) throw e;
    return res.status(409).json({ error: e.message, insufficientFunds: true, ...toClientBatch(getBatchRow(ref), { includeRecipients: true }) });
  }
  res.json(toClientBatch(getBatchRow(ref), { includeRecipients: true }));
});

// ── Dev convenience: top up an account so an insufficient_funds batch can actually be retried
// in this demo — there's no real banking rail behind it, just a direct credit to the balance.
app.post("/api/accounts/:ccy/topup", (req, res) => {
  const { ccy } = req.params;
  const amount = Number(req.body?.amount);
  if (!amount || amount <= 0) return res.status(400).json({ error: "amount must be a positive number" });
  const result = db.prepare("UPDATE accounts SET balance = balance + ? WHERE ccy = ?").run(amount, ccy);
  if (result.changes === 0) return res.status(404).json({ error: `No account held in ${ccy}` });
  res.json(getAccounts());
});

app.post("/api/batches/:ref/reject", (req, res) => {
  const ref = req.params.ref;
  const batchRow = getBatchRow(ref);
  if (!batchRow) return res.status(404).json({ error: "Batch not found" });
  if (batchRow.status !== "pending_approval") return res.status(400).json({ error: `Batch is '${batchRow.status}', not awaiting approval` });

  const approver = (req.body && req.body.approver) || "Sarah Chen";
  const comment = (req.body && req.body.comment) || "";
  db.prepare("UPDATE batches SET status='rejected', approved_by=? WHERE ref=?").run(approver, ref);
  addAudit(ref, `Rejected${comment ? ": " + comment : ""}`, approver);
  res.json(toClientBatch(getBatchRow(ref), { includeRecipients: true }));
});

// ── Bundle one or more Needs-Attention payments into a new real Draft batch — the concrete answer
// to "add it to the next batch": not a status flip, an actual batch that shows up in All batches.
// Original bank details carry over (re-validated fresh, never blindly trusted) so the user opens
// it, reviews/corrects whatever needs fixing, and submits like any other batch. Works for one item
// or many, pulled from one origin batch or several at once — same path either way.
app.post("/api/batches/followup", (req, res) => {
  const items = (req.body && req.body.items) || [];
  if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: "No items given" });

  const sourceRows = items.map(({ id, batchRef }) => {
    const r = db.prepare("SELECT * FROM recipients WHERE id = ? AND batch_ref = ?").get(id, batchRef);
    return r && r.execution_status === "removed" && !r.resolution ? r : null;
  });
  if (sourceRows.some(r => !r)) {
    return res.status(400).json({ error: "One or more items are no longer eligible — already resolved, or not found" });
  }

  const ref = genRef();
  db.prepare(`
    INSERT INTO batches (ref, name, type, status, funding_mode, funding_account, funding_fallback, created_at)
    VALUES (?, ?, 'Follow-up', 'draft', 'single', 'GBP', 'GBP', ?)
  `).run(ref, `Follow-up payments — ${sourceRows.length} recipient${sourceRows.length > 1 ? "s" : ""}`, isoNow());

  const rebuilt = sourceRows.map((r, i) => ({
    ...validateRecipientFields({
      name: r.name, recipientType: r.recipient_type, recipientReference: r.recipient_reference,
      amount: r.amount, currency: r.ccy, country: r.country, destCountry: r.dest_country,
      accountHolderName: r.account_holder_name, account: r.account, paymentMethod: r.payment_method,
      routingCodeType: r.routing_code_type, routingCode: r.routing_code, swift: r.swift,
      purpose: r.purpose, taxId: r.tax_id, email: r.email,
      notes: `${r.notes ? r.notes + " — " : ""}Follow-up from ${r.batch_ref}: ${r.execution_reason}`,
      settlementCurrency: r.settlement_currency, address: r.address, bankName: r.bank_name, bankAddress: r.bank_address,
      // Deliberately not carried forward: paymentDate/amountType — a follow-up batch is a fresh
      // payment request, not a resend of the original instruction, so it shouldn't inherit a
      // (possibly now-past) target date or settlement instruction from the batch that failed.
    }),
    row_num: i + 1,
  }));
  insertRecipients(ref, rebuilt);

  addAudit(ref, `Created from Needs Attention — bundles ${sourceRows.length} previously removed payment${sourceRows.length > 1 ? "s" : ""}`, "James Walker");

  const markFollowup = db.prepare("UPDATE recipients SET resolution='followup_batch', resolution_detail=? WHERE id=?");
  sourceRows.forEach(r => {
    markFollowup.run(ref, r.id);
    addAudit(r.batch_ref, `${r.name} moved into follow-up batch ${ref}`, "James Walker");
  });

  res.json(toClientBatch(getBatchRow(ref), { includeRecipients: true }));
});

// ── Remove a failed payment from its batch — it's not paid, but it doesn't vanish either. It
// moves into the cross-batch "Needs attention" queue (see toClientBatch's `removed`) until someone
// resolves it. Funds were already credited back to the account the moment execution rolled this
// payment as failed — removing it here doesn't touch balances again.
app.post("/api/batches/:ref/recipients/:id/remove-from-batch", (req, res) => {
  const { ref, id } = req.params;
  const batchRow = getBatchRow(ref);
  if (!batchRow) return res.status(404).json({ error: "Batch not found" });
  const recipient = db.prepare("SELECT * FROM recipients WHERE id = ? AND batch_ref = ?").get(id, ref);
  if (!recipient) return res.status(404).json({ error: "Recipient not found" });
  if (recipient.execution_status !== "failed") return res.status(400).json({ error: "Only a failed payment can be removed from its batch" });

  db.prepare("UPDATE recipients SET execution_status='removed' WHERE id=?").run(id);
  const amountDisplay = money(recipient.ccy, parseFloat(String(recipient.amount).replace(/,/g, "")) || 0);
  addAudit(ref, `${recipient.name} removed from batch — ${amountDisplay} stays credited back to your account, never sent`);

  // Once nothing's left pending retry, the batch is fully reconciled — same rule the old
  // local-only simulation used, now backed by a real count instead of an in-memory array.
  const stillFailed = db.prepare("SELECT COUNT(*) AS n FROM recipients WHERE batch_ref=? AND execution_status='failed'").get(ref).n;
  if (stillFailed === 0 && batchRow.status === "partial_failure") {
    db.prepare("UPDATE batches SET status='complete' WHERE ref=?").run(ref);
    addAudit(ref, "Batch reconciled — all payments resolved");
  }
  res.json(toClientBatch(getBatchRow(ref), { includeRecipients: true }));
});

// ── Resolve a removed payment — closes out the obligation one of two honest ways: paid outside
// this batch as a one-off, or settled entirely outside XE. ("Bundle into a follow-up batch" stays
// a local-only demo action for now — it needs its own batch-creation endpoint, not just a status flip.)
app.post("/api/batches/:ref/recipients/:id/resolve", (req, res) => {
  const { ref, id } = req.params;
  const batchRow = getBatchRow(ref);
  if (!batchRow) return res.status(404).json({ error: "Batch not found" });
  const recipient = db.prepare("SELECT * FROM recipients WHERE id = ? AND batch_ref = ?").get(id, ref);
  if (!recipient) return res.status(404).json({ error: "Recipient not found" });
  if (recipient.execution_status !== "removed") return res.status(400).json({ error: "Only a removed payment can be resolved" });
  const resolution = req.body && req.body.resolution;
  if (!["paid_spot", "external"].includes(resolution)) return res.status(400).json({ error: "resolution must be 'paid_spot' or 'external'" });

  db.prepare("UPDATE recipients SET resolution=? WHERE id=?").run(resolution, id);
  const amountDisplay = money(recipient.ccy, parseFloat(String(recipient.amount).replace(/,/g, "")) || 0);
  const lines = {
    paid_spot: `${recipient.name} paid via spot payment (${amountDisplay}) — resolved from Needs attention`,
    external: `${recipient.name} marked resolved outside XE (${amountDisplay})`,
  };
  addAudit(ref, lines[resolution]);
  res.json(toClientBatch(getBatchRow(ref), { includeRecipients: true }));
});

// SPA fallback — this app has no client-side router (everything's in-memory state in one
// component tree), so this only matters for someone loading a URL other than "/" directly. Must
// stay after every /api/* route above so it never shadows a real endpoint; only handles GET so it
// can't accidentally swallow a POST/PATCH/DELETE to a route that doesn't exist.
app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(distDir, "index.html")));

const PORT = process.env.PORT || 8787;
app.listen(PORT, () => console.log(`XE mass payments API listening on http://localhost:${PORT}`));
