# SPEC-011 · Deterministic migration execution

## Objective and dependencies

Execute one explicitly approved, current SPEC-009 manifest into its bound,
pre-provisioned destination bucket. Copy standalone files and extract approved
archive members as individual destination objects. Preserve source immutability,
prevent destination overwrites, and checkpoint each completed operation so a
cancelled or interrupted migration can resume safely.

Depends on SPEC-003/004 readers, SPEC-009 manifests, SPEC-010 approval and the
SPEC-013 authenticated workflow. SPEC-011 does not provision buckets, change
IAM, resolve plan decisions, or report migration completion; SPEC-012 owns
verification and reconciliation.

## Functional requirements

- **FR-001** Offer execution only for the active complete manifest and its
  current explicit SPEC-010 approval. Before starting and before dispatching
  each operation, validate the private approval record, manifest digest and
  version, plan digest, source and destination identities, and source freshness.
  Reject browser-supplied manifests, digests, approval records or operation
  lists as authoritative input.
- **FR-002** Require a distinct, pre-provisioned destination execution role
  separate from the read-only source role. Obtain temporary credentials only
  when execution starts. Scope the destination session to the configured
  destination bucket and the exact approved manifest keys. The source session
  must retain only source listing and read permissions. Never provision either
  role, edit IAM, or grant permissions from the application.
- **FR-003** Execute only canonical manifest operations `copy_standalone` and
  `extract_archive_member`. Treat exclusions and source-container accounting
  as checkpointable non-write outcomes. Reject unresolved operations, unknown
  operation types, scope mismatches, malformed keys and incomplete manifests
  before any destination write.
- **FR-004** Process operations in deterministic manifest order, one destination
  key at a time. Validate that each source reference and archive ancestry maps
  to saved, current evidence. Read source objects conditionally against their
  recorded identity (including ETag when present). A changed or unavailable
  source blocks the affected operation and records a safe failure.
- **FR-005** Stream standalone source bytes and selectively extract only the
  approved logical archive entry. Recursively open the exact parent chain for
  nested entries. Keep packaged documents intact. Never write an archive
  container, unapproved sibling, temporary extraction path or entry rejected
  by archive safety checks. Enforce per-object and cumulative transfer,
  decompression, memory, temporary storage, request and execution limits.
- **FR-006** Create destination objects conditionally so concurrent writes or
  an existing object cannot be overwritten. Do not delete or replace any
  destination object. If a destination key already exists, compare the complete
  object against the current approved source operation using deterministic
  SHA-256 and size checks. Treat an exact match as an idempotent resume; record
  a conflict and stop that operation when equality cannot be established.
- **FR-007** Preserve available source metadata where practical without
  changing file bytes. Record original timestamps and metadata in bounded
  destination metadata or the execution journal when S3 cannot preserve a
  field directly. Do not treat S3 ETags as content digests.
- **FR-008** Persist a private, checksummed execution record bound to the
  manifest digest, approval ID, scope and schema version. Record operation
  identity, status, byte counts, SHA-256, destination identity, attempts and
  fixed-category failures. Commit each outcome atomically before reporting it
  complete. On restart, validate the approval and journal, inspect any
  destination object whose write outcome is uncertain, and resume only pending
  operations. Never infer completion from a cursor alone.
- **FR-009** Provide authenticated start, progress, pause/cancel and resume
  actions through SPEC-013. Cancellation prevents new operations from starting;
  an in-flight atomic object write is awaited or recorded as uncertain and
  rechecked before resume. Keep completed checkpoints and show failed,
  remaining and blocked operation counts. A failed operation must never be
  reported as successful.
- **FR-010** Audit start, resume, operation dispatch and outcome, cancellation,
  source mismatch, destination conflict and resource exhaustion. Use fixed
  categories and bounded identifiers; do not log credentials, file contents,
  presigned URLs or unnecessary personal metadata. A failed audit write blocks
  further writes and leaves the run incomplete.
- **FR-011** Expose migration state and the next action to SPEC-013. No model or
  runtime-agent tool may dispatch or alter migration operations. Execution
  progress is not verification or completion; only SPEC-012 can establish
  success.

## Non-functional and security requirements

- **NFR-001** Keep operation selection, identity checks, source hashing,
  conditional destination creation, accounting, retries and checkpoint
  transitions deterministic application code. Do not use model reasoning.
- **NFR-002** Bound operation count, per-object size, cumulative reads/writes,
  S3 attempts, concurrent work, archive expansion, memory, disk, execution time
  and persisted journal size. Fail visibly before exceeding a limit. Never
  silently skip an operation.
- **NFR-003** Use sequential execution initially. Add concurrency only in a
  separately verified increment with collision and checkpoint race controls.
- **SEC-001** Apply all [mandatory guardrails](../GUARDRAILS.md), especially
  GR-001–020, GR-021–033, GR-038–046, GR-054–078, GR-079–095, GR-103–112 and
  GR-113–136. Enforce the source/destination boundary in temporary AWS session
  policies and in the final HTTP request handler.
- **SEC-002** Preserve source immutability. Reject source-targeted PUT, POST,
  DELETE, multipart or metadata requests at the transport boundary. Destination
  writes must target the exact designated bucket and an approved manifest key.
- **SEC-003** Do not overwrite or delete existing destination objects. Use an
  atomic create-if-absent condition and independently verify any existing
  object before considering it a resumed operation.
- **SEC-004** Treat manifest fields, archive paths and source metadata as
  untrusted even after checksum validation. Revalidate key paths, occurrence
  references, byte limits and source scope in executor code.
- **SEC-005** Never execute file contents. Never extract to a user-controlled
  filesystem path. Do not expose AWS credentials to a model, agent, browser,
  audit message or error response.

## Acceptance criteria

Use synthetic manifests and mocked source/destination adapters. No real
migration, destination writes, IAM changes or cloud provisioning are permitted
in automated tests.

- **AC-001** Attempt execution with missing, stale, corrupt, declined,
  mismatched and revoked approval; changed source; incomplete manifest; wrong
  destination; and stale revision. Verify rejection before destination writes.
- **AC-002** Exercise standalone copy, nested archive extraction, packaged
  documents, duplicate and unnecessary-file exclusions, source containers and
  unresolved operations. Verify only approved preservation operations produce
  destination objects and no archive container is written.
- **AC-003** Test hostile keys, traversal, encoded separators, case/normalised
  collisions, forged operation IDs, extra manifest operations and source keys
  outside scope. Verify backend and transport rejection.
- **AC-004** Race two creates for one key and resume with an exact existing
  object, different content, wrong size or missing digest. Verify no overwrite,
  exact-match idempotency, and visible conflict for uncertain equality.
- **AC-005** Change source size, ETag, availability or archive ancestry between
  approval and read. Verify conditional reads stop the affected operation and
  preserve previous successful checkpoints.
- **AC-006** Pause, cancel and restart during reads, extraction, object upload,
  checkpoint save and uncertain write response. Verify no new dispatch after
  cancellation and safe revalidation before resume.
- **AC-007** Exercise transfer, request, object-size, archive expansion, disk,
  memory and execution limits. Verify bounded failure and an incomplete status.
- **AC-008** Inject source and destination failures, throttling, timeout and
  audit failure. Verify fixed error categories, safe retry limits, checkpoints,
  and no success claim for incomplete work.
- **AC-009** Verify metadata handling, per-operation SHA-256 and byte totals,
  deterministic ordering, private checksummed state, and manifest/approval
  binding across restart.
- **AC-010** Verify source transport rejects all writes; destination transport
  rejects other buckets, prefixes, keys and methods; and execution cannot call
  provisioning, deletion or IAM APIs.
- **AC-011** Exercise the authenticated browser workflow through approval,
  execution start, progress, cancel and resume using synthetic adapters. Verify
  execution remains separate from SPEC-012 verification.
- **AC-012** Run relevant regression, negative, restart and browser tests and
  record evidence in `specs/DELIVERY.md`.

## Out of scope

Bucket provisioning, IAM mutation, automatic permission grants, conflict
renaming, changing an approved manifest, modifying or deleting source or
destination objects, unresolved decision handling, post-migration integrity
reconciliation, proof of retained duplicate equivalents, final storage savings
and migration completion belong outside SPEC-011 or to SPEC-012.
