# Read-only assessment architecture

[main.mjs](../src/main.mjs) orchestrates one run. Both CLI commands build the same in-memory inventory. Of these, only `assess` starts the agent.

```text
S3 listing → local inventory → measured facts ──────────────→ Markdown report
                    └────────→ six storage tools ↔ agent ──→ separate narrative
```

## Inventory and analysis

[s3.mjs](../src/s3.mjs) pages through `ListObjectsV2` in batches of up to 1,000. It records key, size, last modification time, storage class and ETag without opening files. [analysis.mjs](../src/analysis.mjs) counts zero-byte keys ending in `/` separately as folder markers.

[agent.mjs](../src/agent.mjs) starts OpenWorker with fresh state in `state/<run-id>/`. The model chooses among six tools registered by [tools.mjs](../src/tools.mjs) under `storage`. Only the last tool can fetch object bytes.

| Tool | Result |
| --- | --- |
| `storage_overview` | Overall coverage, totals, top folders and extensions, storage classes, age and largest files. Optional `extension` returns only coverage and measured totals for that type. |
| `list_folder` | Up to 30 direct files and 30 subfolders relative to the assessed prefix |
| `organisational_problems` | Counts and up to five examples per rule |
| `suspected_duplicates` | Ten file groups per page, largest potential saving first |
| `suspected_duplicate_folders` | Up to 15 matching tree groups |
| `verify_duplicates` | Content comparison for a known group ID, with any unverified members counted |

Rules flag empty, system and temporary files, missing extensions, problematic characters, copy or version names such as `report (1)` and `_final`, root files, nesting beyond eight folders, folders with over 1,000 direct files and paths differing only by case or separators. These flags make no preservation decisions.

## CLI and chat tool duplicate evidence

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

## Guided workflow

Before opening the browser listener the web launcher validates local
configuration and audit access. Separate STS sessions use ListObjectsV2
with MaxKeys zero and expected owner checks for each bucket. The destination
is never exposed as a storage tool. Startup validates checkpoint checksums,
counts and inventory fingerprint, then evaluates [the next action](../src/workflow.mjs)
before testing model availability. Failure to reach the provider blocks
launch when assessment is required next.

The server enforces scan, baseline assessment and investigation order.
Assessment uses the saved totals, a bounded batch of metadata and the
read-only tools excluding verification. It requires an unfiltered overview
tool result and a successful model reply. Interpretation is bound to the
inventory fingerprint and kept separately from chat. A restart checks
saved pages against S3 on first reuse. A mismatch invalidates dependent
findings and prompts a rescan. Concurrent source changes remain possible.

The server exposes authenticated plan, manifest review and manifest approval
routes. Approval binds a durable private record to one current manifest, plan
and source/destination scope. It does not execute migration. SPEC-012 then
lists the full destination bucket through a temporary list-only session and
hashes only exact manifest keys through exact-key read sessions. It requires
the destination key set to match the approved writes and binds its checksummed
result to the manifest, approval and terminal execution journal. A restart
requires source recheck and a fresh destination reconciliation before the UI
can show verified completion.

## Persistent investigation

The web launcher keeps a private [checkpoint](../src/mission.mjs) for each
source and destination identity pair, prefix, role and regions. One local process owns it at a time.
A saved cursor advances only after the page is written. Checksums detect
accidental corruption of page and progress files. File permissions protect
local data. These checks are not protection against a malicious local owner.
No transcript or credentials is restored. Download prompts are
conversation-local. Manifest approvals live in separate protected mission
state and are exposed again only after saved source evidence passes recheck.

[Logical inventory](../src/inventory.mjs) uses these pages as the durable
source of root records. Reopening a mission recomputes type totals during
the existing page integrity check. Older scans need no conversion. The
browser receives aggregate counts and compressed or standalone stored
sizes. A missing suffix or an unrecognised extension stays unknown.
Name hints cannot establish an archive format or rule out hidden archives.

The backend reads one logical page by index after source validation.
Each root retains the exact key and empty archive ancestry. Its identifier
covers the source bucket, owner, region, key, size, ETag, modification
timestamp and storage class. This binds observed listing metadata only.
ListObjectsV2 does not supply a version ID or prove file integrity.
A changed listing blocks reuse. Rescan resets evidence and keeps cumulative
request and cost counters.

### Planning and manifest proposals

The [planning module](../src/planning.mjs) produces deterministic occurrence
mappings from validated logical inventory and current comparison and
classification evidence. The `storage-planner-v1` agent can return bounded,
validated folder and destination-path suggestions for one 100-occurrence page
at a time. The browser can iterate over all pages, and mapping edits are
paginated and checkpointed page by page. Suggestions cannot set dispositions. Specific questions include
their purpose and affected occurrence IDs; answers are checkpointed as user
planning context and supplied separately on the next refinement. The
suggestions and answers remain bound to current plan evidence. Unanswered
planning questions block readiness while still permitting a complete
reviewable manifest; approval remains blocked until they are resolved. The
[manifest module](../src/manifest.mjs)
canonicalizes a complete plan, including unresolved occurrences, computes a
SHA-256 digest and stores a private versioned artifact through the mission
checkpoint. Approval still requires a ready plan. Authenticated routes can
review bounded pages. Review exposes the digest, scope, evidence and mappings.
SPEC-013 revalidates the checkpointed plan before exposing the next workflow
action. Restart requires the saved source listing to pass recheck before plan
or manifest routes resume. Rescan, source changes, classification reruns,
duplicate rechecks and failed archive retries invalidate dependent planning
and manifest state; the workflow then returns to the relevant evidence step.
The browser keeps reclassification and failed archive retry available after
planning so the user can repair evidence without bypassing these gates.
The authenticated approval route accepts only the active revision and exact
digest, then persists a checksummed approval record bound to the plan and
source/destination identity. Plan, evidence and manifest changes invalidate
approval. Restart requires source recheck. Generation, review and approval
do not perform destination requests or execute migration. Cost estimates use
the configured illustrative source read, retrieval, transfer, request and
destination storage assumptions; unresolved dispositions keep the estimate
incomplete.

SPEC-011 connects an authenticated start, status, pause and cancel workflow to
the deterministic [migration executor](../src/migration.mjs). The executor
revalidates the durable approval before each operation, checkpoints a private
checksummed journal, checks existing objects by size and SHA-256, and uses a
separate destination role with one exact manifest key per temporary session.
The destination transport allows exact-key GET/HEAD and conditional PUT only.
Standalone files and recursively inspected ZIP members stream through bounded
read and write paths. Restart marks interrupted work for source recheck before
approval can be reused.

Conditional PUT is limited to 5 GB per object and 500 GB of planned output
per run. Destination reads, writes and requests are capped in the adapter.
Each run also has a six-hour deadline; it aborts adapter work and checkpoints
an incomplete `migration_time_limit` failure when exceeded. Archive decoding
and selected-member extraction are bounded by the existing 32 MiB input and
output caps, decoder timeout and memory guard.
Execution reaches `ready_for_verification`. SPEC-012 owns post-migration
reconciliation and verified completion. No live migration or IAM change has
been performed.

### ZIP inspection

The authenticated inspection job accepts only the session revision.
It takes ZIP candidates from validated inventory pages in listing order.
The [reader](../src/zip.mjs) uses bounded random access to the ZIP or
ZIP64 central directory. The S3 adapter checks conditional range responses
against the requested offsets, length, ETag and listed size. Small reads
reuse the buffered tail. Selected nested archives are decoded in memory
after checking paths, entry type, method and resource limits. Local
headers, actual expanded sizes and CRCs are checked for selected entries.
Ordinary file payloads remain unverified. Package markers, unsupported
entries and malformed directories produce explicit gaps.

A private report per outer archive records the root identifier and ordered
entries. Parent indices preserve nested ancestry and distinguish repeated
names. Entry metadata stays local. The UI and subsequent chat receive
aggregate counts and coverage gaps. A root advances only after its report
is written within the inventory quota. Restart checks report checksums,
root identities and rebuilt totals. Resume skips completed roots.
The coverage table for S3 objects stays separate from entry counts.

### File classification

The guided workflow offers classification after global comparison, even
with partial coverage. Both steps use the same ordered logical inventory.
The classifier verifies count and size against the comparison and records
unresolved .rar reports separately. It never opens or retries an archive.

The private checksummed report binds the rules, totals and findings to
the source fingerprint and comparison summary. Each finding carries the
source ordinal and applicable ZIP and additional archive entry indices.
The UI shows these as one-based record numbers alongside bounded, escaped
display paths. Identical names remain distinct. Other files are the
complement of the recorded findings in the bound inventory.

Replacement writes an alternate report before switching the progress
pointer. Reopening comparison or rescanning discards dependent findings.
Stale evidence is hidden. The authenticated review route returns up to
20 findings per page. Audit and classification context for follow-up
questions use aggregate results only. No decision authorises exclusion.

### Additional formats and global comparison

The [format dispatcher](../src/formats.mjs) enumerates standalone archive
candidates and unsupported archive entries in saved ZIP directories. It
reopens the necessary ancestor chain, verifies its integrity and reads the
selected member through the normal conditional S3 transport. A separate
[Python process](../src/archive_reader.py) uses explicit read-only
libarchive decoders and zlib. It receives only a name, depth and bounded
input through stdin. The helper runs in isolated interpreter mode with a
minimal environment. This is process separation, not an OS sandbox.
It neither creates filesystem entries nor invokes external extractors.
A private report retains entry order, parent references, paths, timestamps,
sizes and SHA-256 digests. Failed containers retain a fixed issue code.

The RAR reader verifies header and file CRCs independently before accepting
the native decoder's output. Only fixed diagnostic categories leave the
helper. A retry replaces each failed additional report using an alternate
file and an atomic checkpoint pointer. Successful reports are skipped.
Reopening comparison clears the derived match summary while retaining
the source-bound hash journal.

The [global verifier](../src/global.mjs) reads every saved page and joins
ordered reports to root identities. It uses expanded file size to rule out
impossible matches, including across analysis batch boundaries. Same-size
occurrences require matching SHA-256 digests. A private append-only journal
binds successful hashes to the inventory fingerprint and occurrence.
Matching standalone hashes from the earlier whole-object job can be reused.
A ZIP object's digest never serves as a member digest. New range reads
use the original ETag. Changes detected on reuse invalidate findings.

The private match report links each occurrence to its root and entry
ordinals. Ancestor positions identify folders and archive scopes. Shared
counts use the minimum multiplicity of each digest in each pair, excluding
ancestor comparisons. Scope equality covers file content only. Preserve
all path, date and provenance evidence for later decisions. The browser
renders bounded examples as text. Only aggregate verification counts go
into subsequent chat instructions. Chat tools and CLI reports remain
limited to their own inventory windows. Verification of migrated contents
remains future work.

The application handles long jobs outside the model loop. A pause,
disconnect or cancellation interrupts active requests. Resume is explicit.
[Spending reservations](../src/budget.mjs) use integer billionths of a USD
and persist before dispatch, independently of turn and temporary chat limits.
Listing and model requests use the same one-use decision channel as downloads.
Each logical S3 read has a private attempt counter shared with SDK retries.
The transport checks it before reserving costs. Transient read errors can
retry with cancellable backoff. Global verification persists candidate
counts and records exhausted file reads as unresolved. Listing failure,
approval denial, invalid source and checkpoint failure stop affected work.
AWS idle timers refresh as data arrives so a large active download can continue.
The model adapter applies a separate total request deadline.

## Web download approvals

The S3 transport checks the listed object size on every GET attempt,
including retries. [Download approval](../src/download-approval.mjs)
issues a one-use request on the active conversation stream before an
over-budget read. Only an authenticated decision matching both the current
revision and pending ID can resume it. The server computes the estimate and
reserves additional capacity. The model has no approval tool. Other transfer
reservations and local safety limits remain enforced. See the
[approval and estimate policy](CONFIGURATION.md#download-approval).

## Local conversation

The web launcher checks provider access before listening. The check sends
the model ID and a fixed “Reply OK.” prompt using the same authenticated
provider transport as the conversation. Each check has a 10 second timeout,
a 16 token output cap and a 32 KiB response limit. The startup request and
one authenticated retry per process are audited separately from chat budgets.
A failed check blocks questions on the server across conversation resets.
The probe tests request acceptance only. It cannot establish tool support,
account balance or sufficient quota for an investigation.

[web.mjs](../src/web.mjs) serves a static login shell on an ephemeral IPv4
loopback port. The terminal code stays in page memory. API requests require
the matching Host, Origin, bearer code and JSON shape. A fresh revision
rejects stale tabs. One turn runs at a time. The page consumes newline-delimited
JSON, renders only text, and separates interpretation from tool evidence.
A restrictive content security policy blocks embedded and external resources.

[investigation.mjs](../src/investigation.mjs) reuses saved pages or lists on demand,
retains one inventory, hash cache, set of tools and OpenWorker session,
and keeps tool results in their native conversation roles. Listing failures
after a page retain partial data. Requests are bounded at the AWS transport
and at a private authenticated loopback [provider adapter](../src/provider.mjs).
The adapter reserves budget before forwarding to a fixed provider endpoint,
rejects redirects and buffers bounded responses. The real provider key is
added only to the upstream authentication header. No model credentials or
object bytes are included in the browser protocol. Screening covers known
credentials and common secret patterns. It cannot identify arbitrary secrets
hidden in user text or filenames.

The extension lookup matches the final suffix case-insensitively across all
objects in the current analysis batch, including types outside the overview's top 15. It accepts
1–10 ASCII letters or digits without a dot. It reports bytes and decimal MB
without filenames or downloads. Partial listings set `complete` to false.

The adapter distinguishes request, response and provider error size failures.
The adapter reserves 256 KiB for the response before dispatch and accounts
for additional bytes as chunks arrive. It checks the complete stream before
forwarding it to the agent. The 16 MiB ceiling, original deadline, cumulative
transfer budget and temporary storage checks all apply. The audit records
response size without content.

The adapter stops explicit Responses API failure and incomplete events before
the harness retries them. An explicit output cap is reported separately from
an agent limit. The backend distinguishes interrupted, cancelled, failed and
empty runs using fixed categories and discards raw failure messages.

During verification the server sends logical candidate counts, cached
hash counts and processed volume over the existing job response. The
browser estimates remaining time after three seconds of progress.
Approvals and stale updates suppress comparison estimates. A processed
file may still be unresolved. Only the final evidence establishes matches.

The server writes owner-only logs/web-*.jsonl with operation names, counters,
outcomes and fixed error codes. No web report is written. Agent state and scratch
share a private temporary directory. Reset, explicit end, terminal failure
and orderly shutdown remove it. Page exit requests end on a best-effort
basis. Stop the server to finish reliably. A forced kill may leave a
storage-chat-* directory in the OS temporary area. Treat it as sensitive.
