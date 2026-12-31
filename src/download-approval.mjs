import { randomUUID } from 'node:crypto';
import { GuardrailError } from './s3.mjs';

// Planning assumptions in USD per decimal GB and per 1,000 requests.
// These are editable estimates, not a live AWS price feed.
export function downloadRates(env = {}) {
  function rate(name, fallback) {
    const value = env[name] ?? String(fallback);
    if (!/^\d{1,6}(\.\d{1,9})?$/.test(value)) throw new Error('Invalid USD estimate setting ' + name);
    return Number(value);
  }
  return {
    egress: rate('S3_EGRESS_USD_PER_GB', 0.12),
    retrieval: rate('S3_RETRIEVAL_USD_PER_GB', 0.03),
    gets: rate('S3_GET_USD_PER_1000', 0.01),
    puts: rate('S3_PUT_USD_PER_1000', 0.005),
    storagePerGbMonth: rate('S3_STORAGE_USD_PER_GB_MONTH', 0.023),
  };
}

export function downloadApproval({ audit, region, emit, signal, rates = downloadRates() }) {
  let pending, declined = false;
  function decide(id, allow) {
    if (!pending || pending.id !== id || typeof allow !== 'boolean') return false;
    pending.finish(allow ? 'approved' : 'declined');
    return true;
  }
  async function request({ size, storageClass }, details) {
    if (declined || pending) throw new GuardrailError('download_budget_exhausted');
    const abort = signal();
    abort.throwIfAborted();
    const retrieval = storageClass === 'STANDARD' ? 0 : rates.retrieval;
    const usd = size / 1e9 * (rates.egress + retrieval) + rates.gets / 1000;
    return confirm({ size, ...details, usd, rates: { ...rates, retrieval } });
  }
  async function confirm(details) {
    const abort = signal();
    abort.throwIfAborted();
    if (pending) throw new GuardrailError('approval_pending');
    const id = randomUUID();
    const quote = { id, region, ...details };
    const kind = details.kind || 'download';
    audit(kind + '_approval_requested', quote);
    const decision = await new Promise(resolve => {
      function cancel() { finish('cancelled'); }
      function finish(result) {
        abort.removeEventListener('abort', cancel);
        pending = null;
        resolve(result);
      }
      pending = { id, finish };
      abort.addEventListener('abort', cancel, { once: true });
      emit({ approval: quote });
    });
    audit(kind + '_approval_decision', { id, decision });
    if (decision !== 'approved') {
      if (kind === 'download') declined = true;
      throw new GuardrailError(kind + '_approval_declined');
    }
    abort.throwIfAborted();
  }
  return { request, decide, confirm };
}
