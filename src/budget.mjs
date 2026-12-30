import { GuardrailError } from './s3.mjs';
import { downloadRates } from './download-approval.mjs';

export function costBudget({ mission, limits, rates = downloadRates(), approvals, audit, signal }) {
  const spend = mission?.state.spend ?? { aws: 0, model: 0, attempts: 0, calls: 0, downloads: 0 };
  let busy = false;
  async function account(action, detail = {}, volume) {
    if (busy) throw new GuardrailError('concurrent_reservation');
    busy = true;
    try {
      signal().throwIfAborted();
      const model = action === 'model';
      const key = model ? 'model' : 'aws';
      const retrieval = detail.storageClass === 'STANDARD' ? 0 : rates.retrieval;
      const usd = model ? (detail.input * limits.inputRate + detail.output * limits.outputRate) / 1e6
        : action === 'ListObjectsV2' ? limits.listRate / 1000
        : action === 'GetObject' ? detail.size / 1e9 * (rates.egress + retrieval) + rates.gets / 1000 : 0;
      const projected = spend[key] + Math.ceil(usd * 1e9);
      if (!Number.isSafeInteger(projected)) throw new GuardrailError('invalid_cost');
      const budget = model ? limits.modelBudget : limits.awsBudget;
      const cost = { budget, spent: spend[key] / 1e9, total: projected / 1e9 };
      const over = usd > 0 && projected > Math.round(budget * 1e9);
      if (action === 'GetObject' && (over || volume.excess))
        await approvals.request(detail, { ...volume, ...cost });
      else if (over)
        await approvals.confirm({ kind: key, action, usd, ...cost, ...detail,
          inputRate: limits.inputRate, outputRate: limits.outputRate, listRate: limits.listRate });
      signal().throwIfAborted();
      spend[key] = projected;
      if (model) spend.calls++;
      else spend.attempts++;
      if (action === 'GetObject') spend.downloads += detail.size;
      audit('cost_reserved', { action, ...cost, usd });
      mission?.save();
    } finally { busy = false; }
  }
  return { account, spend };
}
