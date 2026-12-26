# Read-only assessment architecture

[main.mjs](../src/main.mjs) orchestrates one run. Both commands build the same in-memory inventory. Only `assess` starts the agent.

```text
S3 listing → local inventory → measured facts ──────────────→ Markdown report
                    └────────→ six storage tools ↔ agent ──→ separate narrative
```

## Inventory and analysis

[s3.mjs](../src/s3.mjs) pages through `ListObjectsV2` in batches of up to 1,000. It records key, size, last modification time, storage class and ETag without opening files. [analysis.mjs](../src/analysis.mjs) counts zero-byte keys ending in `/` separately as folder markers.

[agent.mjs](../src/agent.mjs) starts OpenWorker with fresh state in `state/<run-id>/`. The model chooses among six tools registered by [tools.mjs](../src/tools.mjs) under `storage`. Only the last tool can fetch object bytes.

| Tool | Result |
| --- | --- |
| `storage_overview` | Coverage, totals, usage by top-level folder, extension, storage class and age, and ten largest files |
| `list_folder` | Up to 30 direct files and 30 subfolders relative to the assessed prefix |
| `organisational_problems` | Counts and up to five examples per rule |
| `suspected_duplicates` | Ten file groups per page, largest potential saving first |
| `suspected_duplicate_folders` | Up to 15 matching tree groups |
| `verify_duplicates` | Content comparison for a known group ID, with any unverified members counted |

Rules flag empty, system and temporary files, missing extensions, problematic characters, copy or version names such as `report (1)` and `_final`, root files, nesting beyond eight folders, folders with over 1,000 direct files and paths differing only by case or separators. These flags make no preservation decisions.

## Duplicate evidence

- **Suspected files** have equal nonzero sizes and either a matching nonempty ETag or the same basename with differing ETags. Multipart uploads and encryption make ETags unreliable as content hashes. Groups can overlap, so summing potential savings can double-count files.
- **Suspected folders** have matching SHA-256 fingerprints of ordered relative paths, sizes and ETags across the listed trees. The algorithm skips markers and zero-total trees and suppresses nested groups when all parents already match. This compares metadata only. Folders remain unverified.
- **Verified files** share a locally computed SHA-256 content digest. The tool accepts a group ID such as `dup-1`, never a download key. It uses conditional `GetObject` with the listed ETag, checks the stream length and caches successful hashes for the run. A group can contain both verified sets and unreadable members. Without a match, any failed check leaves the group unverified.

## Guardrails and audit trail

- The SDK assumes the [read role](AWS-SETUP.md) through STS with a scoped session policy for `s3:ListBucket` and `s3:GetObject`. The S3 transport independently checks the HTTP method, host, bucket, prefix and query before dispatch. It allows only scoped listing and object reads.
- The harness runs with sandboxing off and approvals disabled. The agent has only the six registered tools, with no shell or arbitrary AWS interface. Planning, memory, scheduling and built-in history and user prompts are disabled. Revisit approvals before adding any write tool.
- Tools expose metadata and verdicts without object contents or AWS credentials. Instructions treat names as untrusted data. Code escapes control and invisible characters and truncates long names. Report rendering also escapes HTML opening brackets and Markdown image syntax in model prose.
- The transport, verification code, tool wrappers and harness enforce [resource limits](CONFIGURATION.md#per-run-limits). Oversized tool results return errors.
- [audit.mjs](../src/audit.mjs) synchronously appends timestamped JSON lines to `logs/audit-<run-id>.jsonl`. Each tool invocation and S3 HTTP attempt must log successfully before execution. Other events record run scope and limits, inventory completion, tool timing and errors, model usage and agent completion.
- `reports/assessment-<run-id>.md` separates any model narrative from code-generated JSON covering the overview, problems, suspected group counts, verification outcomes and usage.
