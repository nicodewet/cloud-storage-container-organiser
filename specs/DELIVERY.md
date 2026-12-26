# Delivery status

**Next priority — [SPEC-001, Local Web Application](001-local-web-application/spec.md).** Specified and outstanding. The current milestone is a read-only CLI assessor. No web acceptance criteria have been verified.

[Product requirements](PRODUCT.md) and [mandatory guardrails](GUARDRAILS.md) govern every increment. The source must remain unchanged. The target is a new, logically organised S3 repository of directly accessible files with no archive containers.

## Evidence and limitations

At `ae27980`, application code and tests are unchanged since `5daabc7`. On 2026-12-26, `npm test` passed **15/15** on Node 20.20.2. The [suite](../test/guardrails.test.mjs) uses synthetic objects, a fake S3 transport and local STS and model servers. Verification below covers those cases only. No live AWS, external model, browser or migration behaviour was tested.

| Capability | Implementation status | Verified by tests and remaining gaps |
| --- | --- | --- |
| Source investigation | Implemented in [s3.mjs](../src/s3.mjs) and [main.mjs](../src/main.mjs). Scoped listing, local analysis and Markdown reports. | Tests cover temporary role credentials, session policy, listing and rejection of writes and out-of-scope requests. Report generation and truncated pagination lack end-to-end coverage. |
| Agent investigation | Partial. [agent.mjs](../src/agent.mjs) sends one fixed prompt in a fresh session. | The real harness exposes six tools, receives tool evidence and rejects an unregistered tool. No user-directed dialogue or follow-up context. |
| Duplicate and unnecessary file detection | Partial. [Analysis](../src/analysis.mjs) flags names and matching trees. [Tools](../src/tools.mjs) hash selected nonempty object groups. | Tests confirm SHA-256 matches, mismatches and failed reads. Different names and ETags can hide identical files. Groups can overlap. Folder matches remain suspected. Fixed rules cannot authorise exclusions. |
| Safety and observability | Partial. Per-run limits, restricted tools, local state and [audit events](../src/audit.mjs). | Tests cover retries, download and tool limits, model calls, token cancellation, hostile names, selected secret leaks and audit failure. Input cancellation follows usage reports. No explicit elapsed-time, memory or temporary storage budgets. Tool logs record timing and errors without full verdict evidence. |

The in-memory inventory stops at 50,000 current objects. Separate prefix scans cannot reconcile across runs. S3 archival storage classes and missing decryption permissions can prevent reads. Archive files are opaque objects. See [operational limits](../docs/CONFIGURATION.md) and [architecture](../docs/ARCHITECTURE.md). No preservation plan, approval, destination writer or migration verifier exists.

## Proposed roadmap

Identifiers are stable. Only SPEC-001 has a feature specification. Later rows are proposed increments, all outstanding. Dependencies describe the capabilities needed for delivery. Apply resource controls, evidence capture, privacy and negative tests in each increment.

| ID | Outcome | Depends on |
| --- | --- | --- |
| SPEC-001 | Local, protected multi-turn investigation with existing tools, evidence, progress and errors | CLI assessor |
| SPEC-002 | Reusable logical inventory with source identity, provenance, mixed and unknown types, coverage gaps and cumulative usage accounting | CLI assessor |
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

Format extensions feed the same inventory and downstream checks. Unsupported archives remain explicit blockers to completion. Never copy them intact. Migration remains incomplete until SPEC-012 verifies the result.

## SPEC-001 review for human decision

The narrow read-only scope fits the product. The blanket security reference omits the explicit guardrail IDs required by governance. Before implementation, review these proposed clarifications.

- **Scope and context.** Reference the existing inventory, harness and tools as dependencies. Define session lifetime, scope isolation and follow-up evidence reuse (FR-004–007). Distinguish measured facts, verified findings, inferences and gaps. Clarify that existing problem flags remain available while new exclusion classification is deferred. Cloud deployment is outside initial product scope despite the blanket promise of later delivery.
- **Backend and browser.** Map SEC-001–004 to GR-001–006, GR-014–033 and GR-113–120. Add negative tests for unauthorised local clients, cross-site requests, DNS rebinding, invalid inputs, unsafe rendering and direct endpoint bypass. Preserve duplicate evidence distinctions (GR-054–058).
- **Privacy and limits.** Reference GR-034–041, GR-103–105, GR-107, GR-109–112, GR-121–122 and GR-126–129. Specify provider disclosure, metadata minimisation, protected session state, redacted errors and audits, bounded multi-turn usage and observable incomplete results. Clarify GR-034's absolute secret prohibition against the provider authentication required for a live response. Do not assume an exception.
- **Acceptance evidence.** Under GR-130–131 and GR-134–136, give criteria stable IDs and test context, responsiveness and failure paths with local fixtures. Track the genuine LLM response criterion separately. A scripted provider cannot satisfy it.
