# Delivery status

**[SPEC-001, Local Web Application](001-local-web-application/spec.md) is complete.**
All 21 acceptance criteria have recorded evidence. [SPEC-013](013-mission-workflow/spec.md)
is complete for the specified local investigation scope.

## [SPEC-006](006-unnecessary-files/spec.md) · Unnecessary file classification

Implemented in the guided workflow. All 112 backend tests and the separate
Firefox workflow passed with synthetic services.

- AC-001 · Classification tests check exact names, atypical sizes,
  independent rule selection, hidden files and metadata precedence.
- AC-002 · Repeated nested paths retain separate evidence. A failed RAR
  stays unresolved and the retry test observes no extra payload request
  from classification.
- AC-003 · Workflow and classification tests check ordering, invalid rules,
  paging, restart, rerun, rescan and invalidation on archive retry. Firefox
  opens an uncertain finding from the guided action.

[Rule and checkpoint limits](../docs/CONFIGURATION.md#file-classification)
apply. No exclusion or migration is authorised.

## [SPEC-007](007-interactive-exploration/spec.md) · Interactive storage exploration

The authenticated read-only explorer searches and filters saved logical
inventory by path, folder, type, size, archive location, duplicate status and
classification status. Stable occurrence references support detail views
with provenance, archive ancestry, verified duplicate set, applied
classification rule and saved evidence state. Aggregate unresolved coverage
is shown with its recorded reason. Query work does not trigger storage or
model calls. The service checks validated mission checkpoints.

Synthetic backend coverage exercises search, folder and archive filters,
classification detail, forged and overlong query rejection, audit redaction
and absence of additional storage or provider calls. The full test suite
passed after the explorer fixture's configured prefix was corrected. Syntax
checks and `git diff --check` passed.

The guided conversation already supports contextual agent follow-up
questions under the existing provider disclosure and usage controls. The
explorer does not automatically send search results to the model. Aggregate
archive gaps cannot be mapped to every missing occurrence because existing
checkpoints do not retain a per-occurrence record for all failures. These
gaps remain visible as aggregate blockers. SPEC-007 is implemented for the
available saved evidence model. Browser-specific explorer interaction has
not yet been separately exercised in Firefox.

## [SPEC-008](008-reorganisation-planning/spec.md) · Reorganisation planning

An initial local planning slice is implemented. It accounts for saved
logical occurrences, defaults to preserving content, validates proposed
destination paths, detects normalized key collisions, and rejects exclusions
without matching verified duplicate or confident classification evidence.
The plan is stored with a checkpoint basis and rebuilt when evidence changes.
The browser pages editable mappings in groups of 100 and keeps unsaved edits
when changing pages. A separate `storage-planner-v1` agent suggests folders
and mapping paths for one page per request; the browser can iterate over every
page in the plan. The backend validates every reference and path; the model
cannot set dispositions. The agent can ask
specific bounded questions and explain how an answer informs organization.
Answers are checkpointed as user context separately from storage evidence and
are passed to the next refinement. The browser allows reviewing and applying
individual suggested paths. It performs no storage writes. Configurable planning estimates now
separate compressed source reads, expanded destination bytes, one time
retrieval/transfer/GET/PUT assumptions and monthly destination Standard
storage. The same assumptions and estimates are bound into the review
manifest. Estimates remain incomplete while a disposition is unresolved.

Planning now distinguishes a complete plan that can produce a reviewable
manifest from a ready plan that can proceed to approval. Unresolved
dispositions and uncertain classifications remain visible in the manifest
and block approval. Unanswered agent questions block readiness and remain
visible as manifest blockers; saving an answer removes that question from the
active suggestion and keeps the answer labeled as user context. Structural archive failures are recorded with their
saved failure reason. No cloud writes or live provider calls are made.

Planning state is revalidated before SPEC-013 advertises the next action.
After restart, saved plans and manifests remain unavailable until the source
listing recheck succeeds; an unchanged recheck restores the saved plan and
manifest review. Source changes and rescan clear downstream planning records.
Reclassification and retrying failed additional archives are available after
planning and clear dependent planning and manifest state before new evidence
is used. SPEC-013 now guides those recovery paths back through the required
checks.

The final serial backend suite passes **134/134** and Firefox planning and
manifest workflows pass **4/4**. The acceptance evidence is:

| Criterion | Evidence |
| --- | --- |
| AC-001 | Planning reports scan, assessment, ZIP, additional archive, duplicate and classification blockers; source change and restart tests verify stale evidence is rejected. |
| AC-002 | The mixed planning fixture retains standalone, unknown, packaged, repeated and nested archive occurrences with distinct IDs and provenance. |
| AC-003 | Agent suggestion tests distinguish model paths and questions from deterministic dispositions and saved user context; unsupported model exclusions are rejected. |
| AC-004 | Firefox and backend tests exercise a targeted question, its reason, a separate saved answer, and resumed refinement. Unanswered questions block readiness. |
| AC-005 | Case-normalized mapping collisions remain visible and block manifest generation. |
| AC-006 | Verified duplicate and deterministic unnecessary-file exclusions, protected sidecar classification, archive gaps and per-occurrence metadata/provenance are covered by planning, classification and manifest tests. |
| AC-007 | Deterministic planning estimates check compressed source reads, expanded destination bytes, request counts, and configured one-time and monthly costs. |
| AC-008 | Restart, unchanged source recheck, source change, scope isolation, rescan, classification rerun, failed archive retry and duplicate retry exercise plan/manifest invalidation. |
| AC-009 | Hostile suggestions, invalid paths, stale requests and approval attempts are rejected; synthetic storage request counts confirm planning and review perform no destination writes. |
| AC-010 | Bounded 100-item model pages, inventory and manifest size limits, incomplete archive evidence, and general execution/resource limits fail visibly without dropping accounted occurrences. |
| AC-011 | A complete unresolved plan produces a reviewable manifest; approval is rejected until the plan is ready. Planning has no approval or destination-write operation. |
| AC-012 | `node --test --test-concurrency=1 test/*.test.mjs` passed 134/134; `FIREFOX=/Applications/Firefox.app/Contents/MacOS/firefox node test/manifest-browser.mjs` passed 4/4 with synthetic services. |

SPEC-008 is **complete** for its specified planning scope. SPEC-009 and
SPEC-010 own deterministic manifest details and formal approval; migration
execution and verification remain later roadmap items.

## [SPEC-009](009-deterministic-migration-manifest/spec.md) · Deterministic migration manifest

The deterministic manifest path is implemented behind an authenticated
backend gate. It requires a complete current plan, accounts for logical
occurrences and listed roots, records dispositions and evidence, canonicalizes
the proposal, computes a SHA-256 digest, persists a private version, and
serves bounded review pages. Repeated generation reuses the matching digest.
The manifest route does not call S3 or approve execution.

Backend coverage verifies deterministic digest reuse and canonical export,
version changes, stale review rejection, source rechecks, exclusion evidence,
ZIP structure accounting, bounded pages, private-artifact corruption
rejection, and a 3 MiB artifact size limit. The full backend suite passes
127 tests. Firefox 162 workflow checks pass with `puppeteer-core` 24.31.0.
They exercise the explorer, unresolved-manifest review, and multi-page
manifest approval with no extra storage or model calls for approval. No live
cloud writes or provider calls were used for these checks.

The manifest includes unresolved occurrences and exposes blockers in both
the API and browser review. Approval remains blocked until a revised plan
and manifest resolve them. Canonical JSON, digest reuse and versioning,
bounded review pages, persisted checksum validation, source and scope
rechecks, archive structure accounting, and unavailable cost-estimate
labeling are covered by synthetic tests. Cost estimates remain unavailable
because migration pricing assumptions are not configured. SPEC-009 is
implemented. No destination operation is implemented.

## [SPEC-004](004-archive-formats/spec.md) and [SPEC-005](005-global-duplicates/spec.md)

Implemented in the guided web workflow. All 109 backend tests and the
separate Firefox test passed using synthetic services. No live model,
S3 archive or migration operation was used for these checks.

- SPEC-004 AC-001 and AC-002 · [Format tests](../test/formats.test.mjs)
  exercise stored RAR4, 7z, TAR, gzip, TAR.GZ, nesting, packaged files,
  links, traversal, damaged data and expansion limits.
- SPEC-004 AC-003 · An existing ZIP report led to a nested RAR inspection.
  A subsequent restart reused its hashes. [Firefox](../test/browser.mjs)
  exercised the additional inspection action and results.
- SPEC-004 AC-004 · The native reader accepted a damaged synthetic RAR4
  member during testing. Independent CRC checks now reject damaged RAR4
  and RAR5 payloads. Tests verify additional archive retries skip successful
  reports, persist replacement evidence and reopen comparison. The cause of
  a prior generic decoder failure cannot be recovered from its report alone.
- SPEC-005 AC-001 and AC-002 · The same tests compare a nested RAR member,
  a compressed ZIP member and a standalone file across pages. They reject
  a different payload of equal length and a damaged ZIP member. They
  cover complete and partial overlap, occurrence references, differences
  and logical savings.
- SPEC-005 AC-003 · Tests exercise approval before dispatch, pause, reuse
  of prior standalone hashes, restart, source invalidation and rescan.
  Firefox checks progress beside the global action and matching sets.
- SPEC-005 AC-004 · The recovery tests cover transient and persistent
  inactivity, midstream restart, approval denial, pause during backoff,
  continued comparison and retry of failed candidates after restart.
  Firefox verifies the completed, remaining and failed counters.

See [reader and verification limits](../docs/CONFIGURATION.md#additional-archive-formats).
Deployment was tested on macOS. Unreadable formats, unsupported variants
and limits can leave gaps. No copy,
exclusion or migration has been authorised by these results.

## [SPEC-003](003-zip-investigation/spec.md) · ZIP inspection

Implemented for the web workflow. All 95 backend tests and the separate
Firefox test passed using synthetic services.

- AC-001 · [Archive tests](../test/zip.test.mjs) verify sparse offsets
  beyond 4 GiB, ZIP64 entry fields, nested stored and deflated ZIPs,
  selective range reads, duplicate names, ancestry and integrity checks.
- AC-002 · The same tests cover path traversal, special entries,
  encryption, corruption, unsupported methods, sensitive names, package
  markers and resource limits.
- AC-003 · The workflow tests exercise prerequisite enforcement, cost
  approvals, pause and restart, private reports, corruption rejection,
  source invalidation and rescan cleanup. [Firefox](../test/browser.mjs)
  checks the guided action, media totals and transition to comparison.

No live bucket or provider was used. See [inspection limits](../docs/CONFIGURATION.md#zip-inspection).
This is directory evidence. Comparing individual files across archives
and standalone objects is covered by SPEC-005. Additional formats are covered by SPEC-004.

## [SPEC-002](002-logical-inventory/spec.md) · Root inventory

Implemented and verified with synthetic services. All 88 backend tests
and the separate Firefox test passed.

- AC-001 · [Mission tests](../test/mission.test.mjs) cover mixed pages,
  exact provenance, source metadata changes and aggregate privacy.
- AC-002 · Mission tests cover scope isolation, corrupt checkpoints,
  51,000 objects, restart, hash reuse and cumulative charges. The
  [workflow tests](../test/workflow.test.mjs) cover source invalidation.
- AC-003 · [Firefox](../test/browser.mjs) shows ZIP and unknown categories
  and the whole-object warning before the first candidate read.

SPEC-002 covers listing metadata. See SPEC-003 for archive entries.
No live scan, archive reads or migration were performed.

## Duplicate check progress

87 backend tests and the separate Firefox test passed with synthetic
services. Firefox verified progress beside the action, a partial meter,
a batch estimate and cleanup at completion. Resume tests exclude cached
reads from the remaining volume. A 64 MiB synthetic stream demonstrated
incremental hashing and backpressure. This did not test ZIP parsing or
measure peak memory on live data. Later batches have no time estimate.

## Assessment payload recovery

The reported assessment stopped after the fourth provider request started.
The original shared payload error cannot identify the exact failing body.
Request, response and provider error limits now have distinct diagnostics.
The adapter automatically buffers responses up to 16 MiB within the
existing transfer, token, spending, time and state budgets. See
[response limits](../docs/CONFIGURATION.md#large-model-responses).

86 backend tests and the separate Firefox test passed with synthetic
services. A response above 3 MiB completed without a prompt or replay.
Tests also covered split chunks, rejection above the response ceiling
and exhaustion of the cumulative transfer budget. A disappearing scratch
file triggers one fresh storage check. The original live assessment
was not rerun.

## Guided workflow verification

82 backend tests and the separate Firefox test passed with synthetic
services. See [workflow tests](../test/workflow.test.mjs), [browser checks](../test/browser.mjs)
and [mission recovery tests](../test/mission.test.mjs).

| Criterion | Evidence |
| --- | --- |
| AC-001 | Rejected missing, identical and alias buckets, denied access, timed out checks and failed audit before model use. The launcher exited 1 for a missing destination. Distinct synthetic buckets passed. |
| AC-002 | Saved scan with missing settings, access denial, quota failure, missing model or timeout stopped launch. Scan remained usable when the provider failed first. |
| AC-003 | Firefox completed scan, measured assessment, contextual follow-up and duplicate checks with one inventory listing. Planning remained blocked. |
| AC-004 | Incomplete pages and a simulated provider quota failure during assessment preserved checkpoints and spending without advancing. One concurrent retry succeeded. |
| AC-005 | Restart with changed source invalidated assessment before model dispatch. Destination and prefix isolation, checkpoint corruption and chat reset were exercised. |
| AC-006 | Server denied skipped stages and unsupported actions. Model prose without a measured overview could not advance assessment. |
| AC-007 | Only current, bound simulated reconciliation exposed a completion summary. Stale approvals, failed checks, unresolved archives and a completion flag were rejected. Repeat end to end under SPEC-012. |
| AC-008 | Synthetic credit failures exercised scan and assessment startup. Simulated verification and completion messages allow review without credit. Firefox exercised retry. |
| AC-009 | Provider diagnostics covered ambiguous quota, throttling, access, model and connectivity failures. Standalone scan stays independent of the model. |
| AC-010–013 | See resumable investigations below. |

This verification used no live AWS resources or paid provider requests.
Live bucket permissions, regional responses, assessment quality and actual
migration outcomes have not been verified. Existing source-only records
are isolated from the new two-bucket scopes. The baseline uses measured
inventory totals and a bounded first batch. Other batches remain available
for investigation. See SPEC-003 through SPEC-005 for subsequent coverage.


## Live OpenAI verification on 2026-12-30

AC-020 passed in the authorised [synthetic check](../docs/DEVELOPMENT.md#manual-openai-check-ac-020).
The authenticated local web API used OpenWorker and the configured live
OpenAI provider. The storage transport served one complete synthetic listing.

| Turn | Tool evidence | Model answer |
| --- | --- | --- |
| ZIP count and size | Filtered storage overview measured 2 objects and 2,250,000 bytes | 2 ZIP files totalling 2.25 MB |
| Percentage of storage represented by “they” | Overall storage overview measured 3,000,000 bytes across 3 objects | 75%, correctly using the previous ZIP total |

Four provider calls and two tool calls completed across the two turns.
The model identified the current-version coverage limitation. No live AWS
requests, personal inventory or migration operations were involved.

## Web session allowances

The initial web thresholds are 1,000 GB for downloads and 1,100 GB for
combined transfer. The web app separates per-turn, conversation and job
limits from saved AWS and model spending estimates. See [configuration](../docs/CONFIGURATION.md#web-session)
for the new thresholds, timeouts and rates. CLI limits are unchanged.

## Resumable investigations and cost controls

All 71 backend tests and the separate Firefox test passed locally on
Node 20.20.2. The following evidence covers the source investigation
increment of SPEC-013. No live AWS, external model or migration ran.

| Criterion | Local evidence |
| --- | --- |
| AC-010 | A synthetic 51,000-object inventory spanned two batches. Separate tests resumed from a saved cursor, switched chat batches without relisting and isolated scopes. |
| AC-011 | Paused verification reused a completed hash. Cancellation and disconnect prevented pending dispatch. |
| AC-012 | Firefox approved a listing and model request. Backend tests confirmed denial, replay protection and persisted estimates after reset, restart and rescan. |
| AC-013 | A stalled AWS page did not advance. Small disk, turn and chat budgets, competing owners and corrupted progress were exercised. |

The tests do not establish real provider pricing, uninterrupted multi-day
operation, live S3 cursor validity or throughput at terabyte scale. The
browser must remain connected during active work. An interrupted file
restarts from its beginning. Chat turns do not resume across restarts.

## Session usage and download approvals

SPEC-001 FR-009, FR-010 and AC-021 were exercised locally with 61 passing
backend tests and one passing Firefox test. Firefox displayed decimal GB,
the cost estimate and the one-read control. Synthetic tests covered both
thresholds, configured rates, rejection, stale and forged decisions,
replay, disconnect and audit records. No real cloud services were used.
An earlier concurrent run reported a temporary storage or time limit in
a conversation test. It did not recur in the sequential reruns.

The estimate uses [configurable planning assumptions](../docs/CONFIGURATION.md#download-approval).
No live pricing or account billing data was verified. The web spending
approval path now also covers listings and model requests.

## Next delivery

SPEC-002 is next. Extend the saved physical inventory to a reusable logical
inventory. Later capabilities must connect to the workflow before it can
progress beyond investigation. No migration is available or claimed.

## Startup diagnostics on 2026-12-30

58 backend tests and the Firefox test passed with synthetic fixtures.
Tests exercised confirmed credit exhaustion, ambiguous quota, throttling,
access denial, missing model, connection failure, blocked questions without
S3 calls, and one authenticated retry. Firefox verified the impact message
and recovery. This earlier run preceded the stage-specific tests above.
No live provider or AWS calls were made.

## Local verification on 2026-12-30

All 51 backend tests and the separate Firefox test passed with synthetic
fixtures on Node 20.20.2. The backend tests required loopback access.
Firefox timed out on direct launch and passed with the native arm64
launcher. These results cover local regressions only.

## Provider messages on 2026-12-27

51 backend tests and the separate Firefox check passed locally. Synthetic
HTTP 429 responses distinguished credit, quota, rate and unspecified limits.
Firefox verified that a streamed quota failure displayed OpenAI billing
guidance, withheld raw error text and disabled questions until reset.
No additional live provider call was made for these checks.

## Live synthetic check on 2026-12-27

This earlier attempt did not verify AC-020. The authorised ZIP question listed three
synthetic objects locally. OpenAI reported insufficient quota on the
first request, before any agent tool ran. No AWS requests were sent.
The follow-up was skipped. The later authorised check passed.

## Stream failure diagnostics on 2026-12-27

The latest reported run received a provider failure event before any tool
ran. The original code was unavailable. Added fixed categories for known
stream errors and a [synthetic OpenAI check](../docs/DEVELOPMENT.md#manual-openai-check-ac-020).
All 47 offline tests passed, including the synthetic server with a scripted
Responses stream and checks for redaction of unknown errors.

## Web investigation checks on 2026-12-27

`npm test` passed 44/44. A synthetic Responses API stream exercised the
ZIP question through OpenWorker, including a tool call, two matching objects
(2.25 MB) and the result sent back to the scripted provider. A simulated
output cap stopped after one request. Tests cover rare extensions, partial
inventory, invalid filters and sanitised terminal reasons.

The original live stop occurred before any tool call. Its recorded reason
cannot distinguish a limit from another failure. The live cause remains
unverified for that earlier attempt.

## Provider default on 2026-12-27

Assess and web default to OpenAI when `MODEL_API` is unset. Explicit
Anthropic selection remains supported. `npm test` passed 40/40, including
the new provider selection regression.

## Verification on 2026-12-26

Node 20.20.2 on macOS. `npm test` passed **39/39**, including all 15
[regressions](../test/guardrails.test.mjs) and 24 [web checks](../test/web.test.mjs).
The separate [Firefox check](../test/browser.mjs) passed **1/1** using
headless Firefox 162 and Puppeteer Core 24.31.0. The tests use synthetic
objects, mocked AWS, the real OpenWorker SDK and native runtime, and a
scripted local model. See [reproduction instructions](../docs/DEVELOPMENT.md#local-web-verification).

| Criterion | Status and evidence |
| --- | --- |
| AC-001 | Passed locally. `npm run web` served the login page with isolated synthetic settings. The test server bound to 127.0.0.1 and Firefox displayed the fixture scope. |
| AC-002 | Passed. Captured model input and rendered reply through OpenWorker. |
| AC-003 | Passed. The photos folder has one object. The tool result reached the provider and Firefox showed both the count and expandable evidence. |
| AC-004 | Passed. Indirect follow-up retained the marker and prior tool context, obtained new evidence and listed once. |
| AC-005 | Passed. Reset, fresh server and changed prefix isolated views and model requests. Old revisions were rejected. |
| AC-006 | Passed. Firefox saw listing and verification progress during transport delays with earlier messages readable. |
| AC-007 | Passed. Truncation, unreadable objects and a failed provider produced distinct incomplete states. |
| AC-008 | Passed with fixtures. Evidence events distinguish counts, suspected trees, matching hashes and failed reads. Firefox checked the count and unreadable warning. |
| AC-009 | Passed with fixtures. Disclosure appeared before the first model call. Captures excluded known credentials and file bytes. Mocked OpenAI and Anthropic requests used fixed URLs and auth headers with redirects disabled. |
| AC-010 | Passed. Provider error markers were absent from browser responses, rendered text and audit. Web mode emits no report. |
| AC-011 | Passed. SDK wire tests rejected writes, other buckets and prefixes. Harness rejected an unregistered tool. |
| AC-012 | Passed. Bad Host, origin, code, revision, user payloads, overrides and traversal arguments rejected. |
| AC-013 | Passed. Hostile filenames and reply markup remained inert in Firefox. No external loads or added tools. |
| AC-014 | Passed for tested budgets. Multi-turn counters, retries, failed calls, STS, execution clock, input and output reservations, tool and transfer limits and refusal of client overrides were exercised. |
| AC-015 | Passed for tested workload limits. Small metadata, inventory, tool, context and state thresholds caused visible omissions or termination. See quota limitations below. |
| AC-016 | Passed. Owner-only audit, tool outcomes, denial and exhaustion events, inaccessible audit routes and stale revisions checked. |
| AC-017 | Passed. Reset, end, disconnect and shutdown checks left no session or scratch directory. |
| AC-018 | Verified in two parts. Documented production command and login shell smoke-tested with synthetic settings. Firefox completed the question and follow-up against the same server with injected fixtures. No real credentials used. |
| AC-019 | Passed. Automated runs recorded above. |
| AC-020 | Passed on 2026-12-30. See the live OpenAI verification above. |
| AC-021 | Passed with synthetic fixtures and Firefox. See session usage and download approvals above. |

## Remaining limits

- No live AWS, IAM changes or migrations. Live model evidence covers only
  the two OpenAI questions above. Anthropic remains unverified live.
- One local conversation at a time. Web credentials must resolve locally. Startup now checks both shared AWS files and reports missing model settings by name.
  See [configuration](../docs/CONFIGURATION.md#web-session) for cumulative
  reservations, workload bounds and temporary storage polling. These tests do
  not establish hard OS quotas or exact provider billing. Forced termination
  can leave private state. Unknown secrets in free text cannot be reliably detected.
- The [CLI and web server](../docs/ARCHITECTURE.md) share the six read-only
  tools. Inventory covers current versions only. Separate prefixes cannot be
  reconciled. Matching trees remain suspected. Archived and KMS-protected
  objects can remain unreadable. Different names and ETags can hide matches.
  No exclusion or preservation decision follows from these checks.

## Approved roadmap

Identifiers are stable. SPEC-001 through SPEC-011 and SPEC-013 have feature specifications. Other entries await individual specifications. Row order indicates delivery sequence. Dependencies describe the capabilities needed for delivery. Apply resource controls, evidence capture, privacy and negative tests in each increment.

| ID | Outcome | Depends on |
| --- | --- | --- |
| SPEC-001 | Local, protected multi-turn investigation with existing tools, evidence, progress and errors | CLI assessor |
| [SPEC-013](013-mission-workflow/spec.md) | Validate both buckets and required services before startup, resume mission state, guide UI scan and assessment and enforce prerequisites | SPEC-001 |
| [SPEC-002](002-logical-inventory/spec.md) | Extend mission checkpoints with persistent logical inventory, source identity, provenance, mixed and unknown types, coverage gaps, evidence invalidation and cumulative usage accounting | SPEC-013 |
| [SPEC-003](003-zip-investigation/spec.md) | Recursive ZIP/ZIP64 investigation and safe selective entry reads. Preserve packaged documents intact, track sizes, integrity and unresolved contents | SPEC-002 |
| [SPEC-004](004-archive-formats/spec.md) | Extend nested investigation to TAR, GZIP, TAR.GZ, 7z, RAR and discovered formats with bounded sequential processing where needed | SPEC-003 |
| [SPEC-005](005-global-duplicates/spec.md) | Global deterministic duplicate verification across standalone and nested files, archives, trees and backups. Identify partial overlap, unique content, context and potential savings | SPEC-002, SPEC-003 |
| [SPEC-006](006-unnecessary-files/spec.md) | Configurable evidence-based unnecessary file classification across all logical files, with sidecar protection and uncertain cases for review | SPEC-002, SPEC-003 |
| SPEC-007 | Search, filter and explore logical folders, archives, findings and unresolved evidence interactively | SPEC-001, SPEC-003, SPEC-005, SPEC-006 |
| [SPEC-008](008-reorganisation-planning/spec.md) | Iteratively plan preservation, exclusions and collision-free organisation with the user. Estimate costs and compressed source versus expanded destination sizes | SPEC-007 |
| [SPEC-009](009-deterministic-migration-manifest/spec.md) | Human- and machine-readable deterministic manifest accounting for every object, archive hierarchy, entry, mapping, exclusion and unresolved decision | SPEC-008 |
| [SPEC-010](010-human-review-and-approval/spec.md) | Human review and explicit approval bound to immutable manifest digest, source scope and destination. Block conflicts and unresolved decisions, invalidate changed approvals | SPEC-009 |
| [SPEC-011](011-deterministic-migration-execution/spec.md) | Separately permissioned, deterministic execution into a distinct, pre-provisioned bucket. Recheck approval and source identity, copy or recursively extract approved files, preserve metadata where practical and prevent overwrites. Support progress, cancellation and idempotent recovery | SPEC-010, SPEC-003 and applicable format readers |
| [SPEC-012](012-integrity-reconciliation/spec.md) | Verify integrity and reconcile every operation and exclusion against the manifest. Confirm verified retained equivalents, no archive containers and actual storage change. Report failures and block completion on unresolved archives or unmet checks | SPEC-009, SPEC-011 |

Each subsequent feature must expose its prerequisites, evidence, blockers and next action to SPEC-013. SPEC-012 must verify the full workflow including restart after completion.

## [SPEC-010](010-human-review-and-approval/spec.md) · Human review and explicit approval

The authenticated browser and backend support explicit approval of the
current, conflict-free, resolved manifest. The durable checksummed approval
record binds its manifest digest, schema version, plan digest and complete
source and destination scope. Plan changes, manifest changes and source
rechecks invalidate approval with an audit event. Restart preserves a valid
approval only after source recheck. Declining records no approval. Approval
does not execute migration or provision destination resources.

The full backend suite passes 127 tests. Firefox tests cover multi-page
manifest review, explicit approval, unresolved-item blocking and absence of
extra S3 or model calls during approval. Backend tests cover forged and stale
requests, duplicate submissions, concurrent decisions, plan invalidation,
scope isolation, restart recheck and corrupt approval records. No live cloud
writes were used. SPEC-011 now has a synthetic browser workflow; no live
migration was performed.

## [SPEC-011](011-deterministic-migration-execution/spec.md) · Migration execution

SPEC-011 is **complete** for its specified execution scope. The app has a
deterministic executor, a checksummed durable mission journal, authenticated
start/status/pause/cancel routes, and approval-bound browser controls. It
assumes a separate destination role with a session policy scoped to one exact
manifest key. The final S3 request guard allows only exact-key GET/HEAD and
conditional PUT; the source role remains read-only. Standalone files and
selected ZIP, TAR, GZIP, 7z and RAR members use conditional source reads and
streamed SHA-256 checks; ZIP CRC validation is retained. Nested sequential
archives reopen the saved parent chain. Packaged documents are preserved
byte-for-byte. Existing destination objects are accepted only after matching
size and SHA-256. Each run has bounded request, byte, object, archive, journal,
temporary-storage and six-hour execution limits. Execution stops at
`ready_for_verification`; SPEC-012 owns final reconciliation.

At SPEC-011 completion, `npm test` passed **162/162**. Its focused suites
passed **27/27**.
Their synthetic cases cover the approval/source/scope/revision rejection
matrix, standalone and nested archive extraction, packaged files, exclusions
and source-container accounting, hostile and colliding keys, concurrent
conditional creates, existing-object equality and conflict, source changes,
metadata, uncertain writes, cancellation at read/transfer/write/checkpoint
boundaries, request/byte/object/deadline limits, throttling and timeout
categories, audit/checkpoint failure, and resume after restart. The full Firefox
manifest workflow passes **5/5** with synthetic services and exercises approval,
execution, progress, pause, cancel and resume. Archive readers enforce
input/output and expansion caps, CPU and wall-clock timeouts, and a 512 MiB
memory ceiling (with an RSS monitor on macOS); synthetic archive tests exercise
traversal, expansion and private temporary extraction. No live migration, IAM
change or provisioning was performed.

Conditional single-PUT execution currently limits an individual destination
object to 5 GB. A live migration requires a separately configured and
pre-provisioned destination role, which remains intentionally outside this
feature and must be granted by the operator. SPEC-012 is the next roadmap item.

Format extensions feed the same inventory and downstream checks. Unsupported archives remain explicit blockers to completion. Never copy them intact. Migration remains incomplete until SPEC-012 verifies the result.

## [SPEC-012](012-integrity-reconciliation/spec.md) · Integrity verification and reconciliation

The authenticated browser runs deterministic post-migration verification. It
validates the approved manifest and terminal execution journal, checks every
preserved destination object by size and SHA-256, verifies duplicate exclusions
against their retained copies, accounts for exclusions and source containers,
and requires the full destination bucket key set to equal approved destination
writes. A separate temporary role session performs full-bucket listing; each
object read uses a temporary exact-key session. Reconciliation progress and
results are saved in a private checksummed journal bound to the manifest,
approval and execution journal. The browser can pause, cancel and resume. A
process restart requires source recheck and a fresh destination verification
before completion can reappear. No model call is needed for this stage.

The result reports destination object count, destination bytes, source physical
bytes and their content-volume difference. This is not an estimate of AWS
billing or historical storage change. Unexpected destination objects are
reported as blockers and are never deleted or modified.

The destination role needs `s3:ListBucket` on the exact configured bucket ARN
for verification, in addition to destination object read/write grants for
SPEC-011. The application does not change IAM.

Verification evidence: `npm test` passes **172/172**. The SPEC-012 engine,
transport and browser API suites pass **17/17**. The synthetic Firefox workflow
passes **5/5**, including the UI path from migration through destination
verification and verified completion. Tests cover destination pagination,
exact key-set checks, size and hash mismatches, changed final inventory,
resource limits, cancellation and revalidation on resume and process restart.
All tests use synthetic services; no live migration, destination write, IAM
change or resource provisioning was performed.
