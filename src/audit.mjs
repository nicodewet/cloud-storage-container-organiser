import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// Synchronous on purpose: callers record BEFORE acting, so if the log cannot be
// written the action throws instead of happening unrecorded.
export function createAudit(path) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  return (event, data = {}) =>
    appendFileSync(path, JSON.stringify({ at: new Date().toISOString(), event, ...data }) + '\n', { mode: 0o600 });
}
