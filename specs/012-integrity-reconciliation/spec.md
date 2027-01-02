# SPEC-012 · Integrity verification and reconciliation

## Objective and dependencies

Verify the result of one current SPEC-011 execution against its exact approved
SPEC-009 manifest. Confirm every preserved destination object by size and
SHA-256, reconcile every exclusion and source container, inventory the entire
configured destination bucket for unapproved or archive-container objects, and
record measured destination object and byte totals. Only a successful current
reconciliation may establish migration completion through SPEC-013.

Depends on SPEC-009, SPEC-010, SPEC-011 and SPEC-013. Uses saved source
evidence and the durable SPEC-011 journal. SPEC-012 does not modify source or
destination objects, alter the manifest, change IAM, or provision resources.

## Functional requirements

- **FR-001** Offer reconciliation only after a current source recheck and a
  current explicit approval for the exact manifest and source/destination
  scope. Require a valid SPEC-011 journal bound to the manifest digest,
  approval ID, schema version and scope. Reject browser-supplied manifests,
  operation lists, hashes or journal records as authoritative input.
- **FR-002** Use a temporary destination-role session that allows only
  `s3:ListBucket` on the configured destination bucket and `s3:GetObject` on
  exact manifest destination keys. Enforce the boundary at the final request
  handler. Reject every write, delete, multipart, ACL, tagging, provisioning,
  IAM or other bucket request. Never read source object contents during
  reconciliation.
- **FR-003** Validate the canonical manifest and journal before destination
  requests. Require complete accounting, zero unresolved occurrences, valid
  operation references, collision-free destination keys, and a terminal
  execution journal with every writable operation completed and every
  exclusion or source-container row accounted for.
- **FR-004** Stream each listed destination object and compute SHA-256 in
  deterministic manifest order. Require exact key, size and digest equality
  with the completed execution journal and any verified manifest digest.
  Treat ETags as conditional object identity only, never as content hashes.
  Missing, changed, unreadable or mismatched objects remain failed and block
  success.
- **FR-005** Paginate a complete destination-bucket listing under bounded
  request, object, time and byte limits. Require its key set to equal exactly
  the writable manifest destination-key set. Reject missing keys, extra keys,
  folder markers and any object not represented by an approved preservation
  operation. Because archive containers have no destination operation, this
  also proves no extra archive container is present in the destination
  inventory at reconciliation time.
- **FR-006** Reconcile exclusions without destination writes. For every
  verified-duplicate exclusion, resolve its manifest evidence to a retained
  occurrence, require that occurrence to be preserved and verified, and
  compare the exclusion’s verified SHA-256 and size with the retained
  destination object. For every unnecessary-file exclusion, require the
  manifest’s deterministic classification rule evidence. Reconcile directory
  structure and source-container accounting against the journal and manifest.
- **FR-007** Report a bounded result with the manifest digest, approval ID,
  source and destination scope, checked and failed operation counts, excluded
  and accounted counts, actual destination object count and byte total,
  source physical byte total, content-volume difference, and fixed-category
  failures. Do not describe content-volume difference as a bill or guaranteed
  AWS cost. Do not report completion while any mismatch, extra object,
  unresolved archive or unverified exclusion remains.
- **FR-008** Persist a private checksummed reconciliation record bound to the
  manifest, approval, scope and execution journal digest. Checkpoint each
  verified operation atomically before reporting it verified. On restart,
  revalidate approval and source evidence, validate the record, and re-list
  and re-hash destination objects before reusing any success. Never infer
  completion from a cursor or saved success flag.
- **FR-009** Provide authenticated start, status, pause, cancel and resume
  actions through SPEC-013. Cancellation prevents new checks from starting;
  completed verification checkpoints remain available but are revalidated on
  resume. Expose remaining, verified, failed, excluded and accounted counts.
- **FR-010** Audit reconciliation start, resume, operation checks and outcomes,
  destination inventory mismatches, source/approval invalidation, cancellation
  and resource exhaustion. Use bounded identifiers and fixed failure
  categories. Do not log credentials, file contents, presigned URLs or
  unnecessary personal metadata. Failed audit writes stop verification and
  leave reconciliation incomplete.
- **FR-011** Expose the current reconciliation result and next action to
  SPEC-013. Only a current successful record bound to the current manifest,
  approval and scope may advance the workflow to verified completion. No model
  or runtime-agent tool may run reconciliation, alter evidence or claim
  completion.

## Non-functional and security requirements

- **NFR-001** Keep inventory, hashing, exclusion checks, accounting, retry,
  resource limits and completion transitions deterministic application code.
  Do not use model reasoning.
- **NFR-002** Bound destination listing pages, object count, cumulative bytes,
  requests, execution time, journal size and concurrent work. Fail visibly
  before exceeding a limit. Use sequential checks initially.
- **NFR-003** Use conditional destination reads against listed ETags when
  present, plus SHA-256 and size verification. Re-list after verification and
  reject a changed key/size/ETag snapshot before recording success.
- **SEC-001** Apply all [mandatory guardrails](../GUARDRAILS.md), especially
  GR-001–020, GR-021–033, GR-038–053, GR-070–102 and GR-103–136.
- **SEC-002** Reconciliation is strictly read-only. Source and destination
  write methods must be rejected at the transport boundary.
- **SEC-003** Treat manifest, journal, object keys, metadata, S3 listing
  results and cached reconciliation as untrusted. Revalidate scope, paths,
  occurrence references, keys, byte limits, checksums and current bindings in
  backend code.
- **SEC-004** Keep credentials and raw content out of the browser, agent,
  audit trail and errors. Stream and hash bytes without persisting destination
  contents locally.

## Acceptance criteria

Use synthetic manifests, mocked source/destination adapters and temporary
private state. No real migration, destination writes, IAM changes or cloud
provisioning are permitted in automated tests.

- **AC-001** Reject missing, stale, corrupt, declined, revoked or
  scope-mismatched approvals; stale source evidence; incomplete manifests;
  absent/incomplete/uncertain execution journals; and stale browser revisions
  before verification can establish success.
- **AC-002** Verify standalone, nested archive and packaged-document outputs.
  Inject missing objects, wrong sizes, wrong SHA-256, changed ETags, unreadable
  objects and mismatched journal digests. Confirm every failure is visible and
  completion remains blocked.
- **AC-003** Verify duplicate exclusions against retained destination objects
  and deterministic unnecessary-file exclusions against classification
  evidence. Reject forged retained IDs, excluded retained copies, mismatched
  hashes, missing evidence and unresolved exclusions.
- **AC-004** Exercise complete destination pagination, empty destination,
  missing expected keys, extra keys, folder markers, archive-looking extras,
  repeated continuation tokens and listing changes between the initial and
  final snapshots. Verify exact key-set reconciliation.
- **AC-005** Verify source-container and directory accounting, no destination
  archive containers, exact object and byte totals, content-volume reporting,
  and deterministic ordering. Do not infer billed cost from byte totals.
- **AC-006** Pause, cancel and restart during listing, object hashing,
  checkpoint save and final snapshot comparison. Verify checkpoint durability,
  no skipped operation and revalidation before resume.
- **AC-007** Exercise request, object, cumulative read, listing, journal and
  execution-time limits plus source, destination, timeout, throttling and
  audit failures. Verify safe fixed-category errors and incomplete status.
- **AC-008** Verify destination transport permits only scoped ListBucket and
  exact-key conditional GET; rejects writes, deletes, other buckets, methods,
  prefixes and keys; and cannot call provisioning or IAM APIs.
- **AC-009** Verify private checksummed result persistence, manifest/approval/
  journal binding across restart, invalidation after source or scope change,
  and no completion from a forged or stale result.
- **AC-010** Exercise the authenticated browser workflow through execution
  progress, reconciliation start, progress, failure, cancellation, resume and
  verified completion. Confirm completion is available without model access.
- **AC-011** Run relevant regression, negative, restart and browser tests and
  record evidence in `specs/DELIVERY.md`.

## Out of scope

Provisioning buckets, IAM mutation, repairing failed objects, deleting extras,
renaming keys, changing the approved manifest, modifying the source or
destination, estimating actual AWS charges, proving historical storage billing
change and interpreting content through an LLM are out of scope. Failed
reconciliation requires correction through the existing planning, approval
and migration workflow or operator action, followed by another reconciliation.
