// Thin fetch wrappers around the real backend (server/index.js). Every call here hits an actual
// Express route backed by SQLite — nothing in this file simulates a response.
const jsonHeaders = { "Content-Type": "application/json" };

const asJson = async res => {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error || `Request failed (${res.status})`);
    err.insufficientFunds = !!body.insufficientFunds;
    throw err;
  }
  return body;
};

export const getAccounts = () => fetch("/api/accounts").then(asJson);
export const getBatches  = () => fetch("/api/batches").then(asJson);
export const getBatch    = ref => fetch(`/api/batches/${ref}`).then(asJson);

export const uploadBatch = (file, meta) => {
  const fd = new FormData();
  fd.append("file", file);
  Object.entries(meta).forEach(([k, v]) => fd.append(k, v));
  return fetch("/api/batches/upload", { method: "POST", body: fd }).then(asJson);
};

// All four of these mutate a batch's recipients and return the *full*, freshly re-validated
// recipients array (not just the one row touched) — editing or deleting one row can change
// another's duplicate status, so the server always reconciles the whole batch and hands back
// the complete, consistent picture.
export const patchRecipient = (ref, id, patch) =>
  fetch(`/api/batches/${ref}/recipients/${id}`, { method: "PATCH", headers: jsonHeaders, body: JSON.stringify(patch) }).then(asJson);

export const deleteRecipient = (ref, id) =>
  fetch(`/api/batches/${ref}/recipients/${id}`, { method: "DELETE" }).then(asJson);

export const validateBeneficiary = (ref, id) =>
  fetch(`/api/batches/${ref}/recipients/${id}/validate-beneficiary`, { method: "POST" }).then(asJson);

export const replaceFile = (ref, file) => {
  const fd = new FormData();
  fd.append("file", file);
  return fetch(`/api/batches/${ref}/replace-file`, { method: "POST", body: fd }).then(asJson);
};

export const fxPreview = ref => fetch(`/api/batches/${ref}/fx-preview`).then(asJson);
export const submitBatchApi = ref => fetch(`/api/batches/${ref}/submit`, { method: "POST" }).then(asJson);
export const approveBatchApi = (ref, approver) =>
  fetch(`/api/batches/${ref}/approve`, { method: "POST", headers: jsonHeaders, body: JSON.stringify({ approver }) }).then(asJson);
export const rejectBatchApi = (ref, approver, comment) =>
  fetch(`/api/batches/${ref}/reject`, { method: "POST", headers: jsonHeaders, body: JSON.stringify({ approver, comment }) }).then(asJson);
export const retryExecutionApi = (ref, approver) =>
  fetch(`/api/batches/${ref}/retry-execution`, { method: "POST", headers: jsonHeaders, body: JSON.stringify({ approver }) }).then(asJson);
export const topupAccount = (ccy, amount) =>
  fetch(`/api/accounts/${ccy}/topup`, { method: "POST", headers: jsonHeaders, body: JSON.stringify({ amount }) }).then(asJson);
export const removeFromBatch = (ref, id) =>
  fetch(`/api/batches/${ref}/recipients/${id}/remove-from-batch`, { method: "POST" }).then(asJson);
export const resolvePayment = (ref, id, resolution) =>
  fetch(`/api/batches/${ref}/recipients/${id}/resolve`, { method: "POST", headers: jsonHeaders, body: JSON.stringify({ resolution }) }).then(asJson);
export const createFollowupBatchApi = items =>
  fetch("/api/batches/followup", { method: "POST", headers: jsonHeaders, body: JSON.stringify({ items }) }).then(asJson);
