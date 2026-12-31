# SPEC-010 · Human review and explicit approval

## Objective and dependencies

Let the user review and explicitly approve one exact, current SPEC-009
manifest for the validated source and designated destination. Record approval
so SPEC-011 can verify it before execution. Depends on SPEC-009 and the
authenticated mission workflow in SPEC-013. SPEC-010 does not execute
migration operations, provision resources or modify IAM.

## Functional requirements

- **FR-001** Offer approval only for the current, integrity-checked manifest
  and current complete plan in the active validated mission. Bind the review
  to the source bucket, prefix, owner and region and the designated
  destination bucket, owner and region. Reject missing, stale, corrupt,
  incomplete or scope-mismatched evidence in the backend.
- **FR-002** Provide authenticated read-only review of the exact canonical
  manifest identified by its schema version and SHA-256 digest. Show its
  source and destination, mappings, archive ancestry, operations, exclusions,
  evidence, totals, cost-estimate availability and blockers. Keep all pages
  of the bounded review available before and during the approval decision.
  Render names and metadata as untrusted text.
- **FR-003** When the manifest is eligible for approval, ask the user for an
  explicit decision in the application and identify the exact manifest
  digest and bound source and destination. Do not request approval before
  the user can inspect the manifest. A decline, dismissal, disconnect or
  timeout must leave the manifest unapproved.
- **FR-004** Accept approval only through an authenticated, same-origin
  backend action bound to the active mission revision, current manifest
  digest and complete source and destination scope. Validate all fields
  against trusted server state. Reject browser-supplied manifest content,
  arbitrary approval records, stale revisions, replayed requests that could
  change state and mismatched bindings.
- **FR-005** Block approval when the manifest is missing or invalid, its
  accounting is incomplete, destination conflicts remain, any occurrence
  or plan blocker remains unresolved, source evidence requires recheck, or
  any required scope identity is unavailable. Enforce every blocker in the
  backend even if the browser control is bypassed.
- **FR-006** Do not let model output, agent tools, chat text, inferred user
  intent, manifest generation or opening the review establish approval.
  Approval requires the user's explicit action in the approval control.
- **FR-007** Persist a private, integrity-checked approval record bound to
  the manifest schema version and digest, plan digest, complete source and
  destination scope, and approval time. Give the record a stable identifier
  and record the decision in the protected audit trail without credentials,
  raw file contents or unnecessary personal data.
- **FR-008** Invalidate an approval when its manifest or plan changes, the
  bound source or destination identity changes, supporting evidence becomes
  stale or corrupt, or a newer manifest replaces the approved version.
  Preserve the invalidation reason in the audit trail. Never silently
  transfer approval to a replacement manifest.
- **FR-009** On restart, validate the approval record, manifest digest,
  current plan and scope before exposing approval as current. Corrupt,
  incomplete, stale or ambiguous records must fail closed and require a new
  review and explicit approval.
- **FR-010** Expose approval status, bound digest and scope, blockers and
  next action to SPEC-013. Expose only the current valid approval to
  SPEC-011. Keep approval distinct from execution progress and successful
  migration completion.
- **FR-011** Treat a valid approval as authorization for SPEC-011 to consider
  the bound manifest. It does not authorize bucket provisioning, IAM changes,
  changes to the source, operations absent from the manifest or execution
  against another scope. SPEC-011 must independently enforce its execution
  guardrails.
- **FR-012** Make approval and invalidation transitions atomic and safe under
  concurrent requests. A repeated submission for the same current approval
  must not create a second effective approval or advance execution.

## Non-functional and security requirements

- **NFR-001** Approval state transitions must be deterministic for the same
  validated state and inputs. Persist the approval record atomically in the
  protected checkpoint. Do not report approval success until its audit event
  is durable. If audit writing fails, invalidate the approval and fail closed.
- **NFR-002** Bound review-page data, approval request size, persisted record
  size and audit fields. Do not load the entire manifest into a browser
  response when bounded pagination is sufficient.
- **SEC-001** Apply the [mandatory guardrails](../GUARDRAILS.md), especially
  GR-001–006, GR-020–041, GR-070–085, GR-103–112 and GR-113–129.
- **SEC-002** Preserve source immutability and do not issue destination
  writes, deletes, copies, multipart operations, bucket provisioning or IAM
  changes in SPEC-010.
- **SEC-003** Enforce review and approval through backend authentication,
  scope validation, same-origin protections, current-revision checks and
  protected local state. A visible or disabled browser control is not a
  security boundary.
- **SEC-004** Do not expose credentials, raw payloads, private inventory,
  hidden model reasoning or unnecessary personal information in approval
  records, audit events or browser output.

## Acceptance criteria

Use synthetic manifests and saved mission state with mocked services. Run
direct backend, restart and browser tests without live cloud writes.

- **AC-001** Attempt approval with missing, incomplete, corrupt, stale and
  scope-mismatched manifest or plan evidence. Verify backend rejection,
  actionable blockers, no approval record and no destination operation.
- **AC-002** Review a multi-page manifest in the browser. Verify the exact
  digest, schema version, source and destination, operations, exclusions,
  evidence, unresolved items, conflicts and totals are available and safely
  rendered before the approval decision.
- **AC-003** Submit approval without an authenticated current revision, with
  a stale revision, forged digest, altered scope, repeated request or
  untrusted manifest body. Verify rejection or idempotent handling with no
  duplicate approval and no invalid state change.
- **AC-004** Explicitly approve an eligible synthetic manifest. Verify one
  private approval record with the exact manifest digest, plan digest,
  source and destination scope, stable identifier and timestamp, plus a
  protected audit event. Verify no migration operation occurs.
- **AC-005** Verify conflicts, incomplete accounting, unresolved occurrences,
  remaining plan blockers and pending source rechecks block approval in both
  the UI and direct backend requests.
- **AC-006** Send approval-like chat text and model output, generate a
  manifest, open or page through its review, decline, dismiss and disconnect.
  Verify none of these actions creates approval.
- **AC-007** Change the manifest digest, plan, supporting evidence, source
  identity or destination identity after approval. Verify the old approval
  is invalidated, its reason is audited and SPEC-011 cannot consume it.
- **AC-008** Restart with a valid approval and with corrupt, stale,
  mismatched and incomplete approval records. Verify only the valid current
  record is exposed as approved and all other cases require new approval.
- **AC-009** Race concurrent approval, decline and invalidation requests.
  Verify one deterministic current state, no duplicate effective approval
  and no execution side effect.
- **AC-010** Run relevant backend, security and browser regressions with
  synthetic services and record evidence in `specs/DELIVERY.md`.

## Out of scope

Migration execution, destination provisioning, IAM changes, source or
destination mutation, archive extraction during migration, integrity
reconciliation and final completion reporting belong to SPEC-011 and
SPEC-012. SPEC-010 records an explicit, manifest-bound user decision only.
