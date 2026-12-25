// The agent's entire world. Every tool reads the local inventory except
// verify_duplicates, which takes a group ID, so the model can never name an S3 key.
import { GuardrailError } from './s3.mjs';
import { clean, listFolder, organisationalProblems, overview, suspectedDuplicateFolders, suspectedDuplicates } from './analysis.mjs';

const ARCHIVED = new Set(['GLACIER', 'DEEP_ARCHIVE']);
const schema = (properties = {}) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
// Unknown errors are reduced to their class name: messages may carry account details.
const errorCode = error => error instanceof GuardrailError ? error.code : clean(error?.name ?? 'Error', 60);

export function createTools({ inventory, bucket, prefix, limits, audit }) {
  const groups = suspectedDuplicates(inventory);
  const duplicateFolders = suspectedDuplicateFolders(inventory);
  const verifications = new Map();
  const hashes = new Map();

  async function verify(group, signal) {
    const unverified = [];
    for (const object of group.members) {
      if (hashes.has(object.key)) continue;
      if (ARCHIVED.has(object.storageClass)) { unverified.push({ key: clean(object.key), reason: 'archived' }); continue; }
      try {
        signal?.throwIfAborted();
        hashes.set(object.key, await bucket.sha256(object, signal));
      } catch (error) {
        unverified.push({ key: clean(object.key), reason: errorCode(error) });
      }
    }
    const sets = new Map();
    for (const { key } of group.members)
      if (hashes.has(key)) sets.set(hashes.get(key), [...(sets.get(hashes.get(key)) ?? []), key]);
    const verified = [...sets.values()].filter(keys => keys.length > 1);
    const result = {
      groupId: group.id,
      status: verified.length ? 'verified_duplicates' : unverified.length ? 'unverified' : 'not_duplicates',
      verifiedSets: verified.slice(0, 5).map(keys => ({ files: keys.length, examples: keys.slice(0, 5).map(k => clean(k)) })),
      verifiedRedundantBytes: verified.reduce((n, keys) => n + group.members[0].size * (keys.length - 1), 0),
      unverifiedFiles: unverified.length, unverifiedExamples: unverified.slice(0, 5),
    };
    verifications.set(group.id, result);
    return result;
  }

  const tools = {
    storage_overview: {
      description: 'Totals, top-level folders, file types, storage classes, ages and largest files.',
      inputSchema: schema(), execute: () => overview(inventory, prefix),
    },
    list_folder: {
      description: 'Contents of one folder from the inventory. Path is relative to the assessed scope; use "" for its root.',
      inputSchema: schema({ path: { type: 'string', maxLength: 1024 } }),
      execute: ({ path }) => listFolder(inventory, prefix, path),
    },
    organisational_problems: {
      description: 'Counts and examples of rule-based organisational problems.',
      inputSchema: schema(), execute: () => organisationalProblems(inventory, prefix),
    },
    suspected_duplicates: {
      description: 'SUSPECTED duplicate files, 10 groups per page, largest potential saving first. Not proof.',
      inputSchema: schema({ page: { type: 'integer', minimum: 1, maximum: 1000 } }),
      execute: ({ page }) => ({
        totalGroups: groups.length, page,
        groups: groups.slice((page - 1) * 10, page * 10).map(g => ({
          id: g.id, basis: g.basis, files: g.members.length, bytesEach: g.members[0].size,
          potentialRedundantBytes: g.redundantBytes, examples: g.members.slice(0, 5).map(o => clean(o.key)),
          verification: verifications.get(g.id)?.status ?? 'not_attempted',
        })),
      }),
    },
    suspected_duplicate_folders: {
      description: 'SUSPECTED duplicate folders whose names, sizes and ETags match throughout. Cannot be verified by this app.',
      inputSchema: schema(),
      execute: () => ({
        totalGroups: duplicateFolders.length,
        groups: duplicateFolders.slice(0, 15).map(g => ({ ...g, folders: g.folders.slice(0, 5).map(f => clean(f)), totalFolders: g.folders.length })),
      }),
    },
    verify_duplicates: {
      description: 'Compare SHA-256 digests for one suspected group ID. Uses a limited download budget. Returns verdicts, never contents.',
      inputSchema: schema({ groupId: { type: 'string', pattern: '^dup-[0-9]{1,6}$' } }),
      execute: ({ groupId }, signal) => {
        const group = groups.find(g => g.id === groupId);
        if (!group) throw new GuardrailError('unknown_group_id');
        return verify(group, signal);
      },
    },
  };

  let calls = 0;
  const guarded = Object.fromEntries(Object.entries(tools).map(([name, tool]) => [name, {
    ...tool,
    execute: async (args, context = {}) => {
      const callId = context.callId ?? null;
      const started = Date.now();
      calls++;
      audit('tool_started', { tool: name, callId, args }); // throws => the tool does not run
      let result;
      try {
        if (calls > limits.maxToolCalls) throw new GuardrailError('tool_call_budget_exhausted');
        result = await tool.execute(args, context.signal);
        if (JSON.stringify(result).length > limits.maxToolResultChars) throw new GuardrailError('result_too_large');
      } catch (error) {
        result = { error: errorCode(error) };
      }
      audit('tool_finished', { tool: name, callId, ms: Date.now() - started, resultChars: JSON.stringify(result).length, error: result.error ?? null });
      return result;
    },
  }]));

  // Facts for the report come from here, not from the model's prose.
  const facts = () => ({
    overview: overview(inventory, prefix),
    organisationalProblems: organisationalProblems(inventory, prefix),
    duplicates: {
      suspectedGroups: groups.length,
      suspectedDuplicateFolderGroups: duplicateFolders.length,
      verified: [...verifications.values()],
    },
    usage: { ...bucket.usage, toolCalls: calls },
  });
  return { tools: guarded, facts };
}
