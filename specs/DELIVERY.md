# Delivery status

**[SPEC-001, Local Web Application](001-local-web-application/spec.md) is complete.**
All 21 acceptance criteria have recorded evidence. SPEC-013 remains in progress.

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

[SPEC-013](013-mission-workflow/spec.md) is partially implemented. Web startup
checks model access before listening and reports failures in the terminal
and authenticated browser. The source-only investigator supports web
scanning and batch checks even when model access fails. The web launcher
still requires configured model credentials. Saved evidence is a snapshot
bound to source configuration, without automatic detection of changed
objects. Destination checks, the full UI assessment, stage-specific launch
decisions and downstream mission state remain outstanding. Global duplicate
matching across batches remains in SPEC-005.

## Startup diagnostics on 2026-12-30

58 backend tests and the Firefox test passed with synthetic fixtures.
Tests exercised confirmed credit exhaustion, ambiguous quota, throttling,
access denial, missing model, connection failure, blocked questions without
S3 calls, and one authenticated retry. Firefox verified the impact message
and recovery. SPEC-013 AC-008 remains partial pending mission stages.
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

Identifiers are stable. SPEC-001 and SPEC-013 have feature specifications. Other entries await individual specifications. Row order indicates delivery sequence. Dependencies describe the capabilities needed for delivery. Apply resource controls, evidence capture, privacy and negative tests in each increment.

| ID | Outcome | Depends on |
| --- | --- | --- |
| SPEC-001 | Local, protected multi-turn investigation with existing tools, evidence, progress and errors | CLI assessor |
| [SPEC-013](013-mission-workflow/spec.md) | Validate both buckets and required services before startup, resume mission state, guide UI scan and assessment and enforce prerequisites | SPEC-001 |
| SPEC-002 | Extend mission checkpoints with persistent logical inventory, source identity, provenance, mixed and unknown types, coverage gaps, evidence invalidation and cumulative usage accounting | SPEC-013 |
| SPEC-003 | Recursive ZIP/ZIP64 investigation and safe selective entry reads. Preserve packaged documents intact, track sizes, integrity and unresolved contents | SPEC-002 |
| SPEC-004 | Extend nested investigation to TAR, GZIP, TAR.GZ, 7z, RAR and discovered formats with bounded sequential processing where needed | SPEC-003 |
| SPEC-005 | Global deterministic duplicate verification across standalone and nested files, archives, trees and backups. Identify partial overlap, unique content, context and potential savings | SPEC-002, SPEC-003 |
| SPEC-006 | Configurable evidence-based unnecessary file classification across all logical files, with sidecar protection and uncertain cases for review | SPEC-002, SPEC-003 |
| SPEC-007 | Search, filter and explore logical folders, archives, findings and unresolved evidence interactively | SPEC-001, SPEC-003, SPEC-005, SPEC-006 |
| SPEC-008 | Iteratively plan preservation, exclusions and collision-free organisation with the user. Estimate costs and compressed source versus expanded destination sizes | SPEC-007 |
| SPEC-009 | Human- and machine-readable deterministic manifest accounting for every object, archive hierarchy, entry, mapping, exclusion and unresolved decision | SPEC-008 |
| SPEC-010 | Human review and explicit approval bound to immutable manifest digest, source scope and destination. Block conflicts and unresolved decisions, invalidate changed approvals | SPEC-009 |
| SPEC-011 | Separately permissioned, deterministic execution into a distinct, pre-provisioned bucket. Recheck approval and source identity, copy or recursively extract approved files, preserve metadata where practical and prevent overwrites. Support progress, cancellation and idempotent recovery | SPEC-010, SPEC-003 and applicable format readers |
| SPEC-012 | Verify integrity and reconcile every operation and exclusion against the manifest. Confirm verified retained equivalents, no archive containers and actual storage change. Report failures and block completion on unresolved archives or unmet checks | SPEC-009, SPEC-011 |

Each subsequent feature must expose its prerequisites, evidence, blockers and next action to SPEC-013. SPEC-012 must verify the full workflow including restart after completion.

Format extensions feed the same inventory and downstream checks. Unsupported archives remain explicit blockers to completion. Never copy them intact. Migration remains incomplete until SPEC-012 verifies the result.
