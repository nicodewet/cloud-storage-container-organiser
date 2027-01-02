// Downstream records must come from trusted deterministic services. No browser
// route or model supplies these records.
import { createHash } from 'node:crypto';
const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'
  ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const same=(a,b)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
export function nextAction(state, downstream) {
  if (!state.complete) return 'scan';
  if (!state.assessment) return 'assess';
  if ((state.zip?.done ?? 0) < (state.types?.zip?.count ?? 0)) return 'archives';
  const extra = (state.types?.archive?.count ?? 0) + (state.zip?.issues?.unsupported_archive ?? 0);
  if ((state.formats?.done ?? 0) < extra) return 'formats';
  if (!state.global && (state.count !== undefined || state.offset < state.pages)) return 'verify';
  if (state.global && !state.classification) return 'classify';
  if (state.approval?.status === 'requires_recheck') return 'approval_recheck';
  if (state.planning?.manifestEligible) {
    const planDigest=digest(state.planning);
    if (!state.manifest || (state.manifest.planDigest && state.manifest.planDigest!==planDigest)) return 'manifest';
    if (state.manifest.unresolved || state.manifest.blockers?.length) return 'manifest_blocked';
    if (state.approval?.status === 'approved') {
      const reconciliation=downstream?.reconciliation;
      if (reconciliation?.current===true&&reconciliation?.success===true&&reconciliation?.integrity===true&&
          reconciliation?.accounted===true&&reconciliation?.unresolved===0&&reconciliation?.unresolvedArchives===0&&
          reconciliation.digest===state.manifest.digest&&same(reconciliation.scope,downstream.scope)&&
          reconciliation.destination===downstream.destination) return 'complete';
      if (state.migration?.status==='ready_for_verification') return 'reconcile';
      return state.migration?'migration':'approved';
    }
    return 'approval';
  }
  if (state.classification?.incomplete || state.classification?.totals.review.count) return 'blocked';
  if (state.global?.incomplete || state.skipped || !downstream) return 'blocked';
  const { manifest, approval, reconciliation } = downstream;
  if (!manifest?.digest || !manifest.scope || !same(manifest.scope,downstream.scope) ||
      !manifest.destination || manifest.destination !== downstream.destination ||
      manifest.sourceCurrent !== true || manifest.accounted !== true || manifest.unresolved !== 0 ||
      manifest.unresolvedArchives !== 0 || manifest.conflicts !== 0) return 'blocked';
  const bound = record => record?.digest === manifest.digest && same(record.scope,manifest.scope) &&
    record.destination === manifest.destination;
  if (!bound(approval) || approval.explicit !== true || approval.current !== true) return 'blocked';
  if (!reconciliation) return 'reconcile';
  return bound(reconciliation) && reconciliation.current === true && reconciliation.success === true &&
    reconciliation.integrity === true && reconciliation.accounted === true && reconciliation.unresolved === 0 &&
    reconciliation.unresolvedArchives === 0 ? 'complete' : 'blocked';
}

export function workflowSummary(state, downstream) {
  const next = nextAction(state, downstream);
  if (next !== 'complete') return { next };
  const { digest, destination, integrity, accounted } = downstream.reconciliation;
  return { next, reconciliation: { digest, destination, integrity, accounted } };
}

export function webScope(scope, env = process.env) {
  const destination = env.S3_DESTINATION_BUCKET;
  const owner = env.S3_SOURCE_OWNER ?? scope.roleArn.split(':')[4];
  const destinationOwner = env.S3_DESTINATION_OWNER ?? owner;
  const destinationRegion = env.S3_DESTINATION_REGION ?? scope.region;
  for (const [name, bucket] of [['S3_BUCKET', scope.bucket], ['S3_DESTINATION_BUCKET', destination]]) {
    if (!bucket || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) ||
        /\.\.|^\d+\.\d+\.\d+\.\d+$|^(xn--|sthree-|amzn_s3_demo_)|(-s3alias|--ol-s3|\.mrap|--x-s3|--table-s3)$/.test(bucket))
      throw new Error('Set ' + name + ' to an existing general-purpose S3 bucket name.');
  }
  if (destination === scope.bucket) throw new Error('S3_DESTINATION_BUCKET must differ from S3_BUCKET.');
  if (![owner, destinationOwner].every(id => /^\d{12}$/.test(id)))
    throw new Error('Check the 12-digit S3_SOURCE_OWNER and S3_DESTINATION_OWNER.');
  if (![scope.region, destinationRegion].every(r => /^[a-z]{2}-[a-z0-9-]+-\d+$/.test(r)))
    throw new Error('Check AWS_REGION and S3_DESTINATION_REGION.');
  return { ...scope, owner, destination, destinationRegion, destinationOwner };
}
