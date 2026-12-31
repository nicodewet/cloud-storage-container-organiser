# SPEC-009 · Deterministic migration manifest

## Objective and dependencies

Create a versioned, human-readable and machine-readable manifest from a
complete current SPEC-008 plan, including one with unresolved items. The
manifest precisely accounts for every
source object and discovered logical occurrence and can be consumed by a
deterministic executor without further model reasoning. Depends on SPEC-008
and validated evidence from SPEC-001 through SPEC-007. SPEC-010 owns review
and approval. SPEC-009 does not approve or execute migration.

## Functional requirements

- **FR-001** Generate a manifest from a current and complete planning record
  bound to the validated source bucket, prefix, owner and region and
  designated destination bucket, owner and region. Enforce the
  prerequisite in the backend. Reject stale, missing, corrupt or incomplete
  plan evidence. A complete plan may contain unresolved items and need not be
  ready for approval.
- **FR-002** Produce deterministic JSON and a human-readable rendering from
  the same canonical manifest data. Define a schema version and canonical
  ordering for roots, logical occurrences, operations, evidence references,
  exclusions, gaps and mappings. Repeated names and paths remain distinct
  by stable occurrence identity.
- **FR-003** Account for every listed source object and every discovered
  logical occurrence, including nested archive entries, packaged documents,
  directories, unknown types and unresolved entries. Account for archive
  containers as source containers and never as destination copy operations.
  Identify incomplete discovery and gaps explicitly. Never silently omit an
  object, entry or decision.
- **FR-004** For each occurrence, record its stable source reference,
  original source object identity, original path, archive ancestry and entry
  reference where applicable, available metadata and integrity evidence,
  selected disposition, rationale, supporting evidence references and
  destination key or explicit absence of one. Separate verified facts,
  model recommendations, user context and unresolved status.
- **FR-005** Support deterministic operations for copying a standalone file,
  extracting and copying an archive member, excluding a verified duplicate,
  excluding a confidently classified unnecessary file, and recording an
  unresolved item. Do not include an executable operation for unresolved
  items or archive containers. Preserve exact parent and occurrence
  relationships required by nested extraction.
- **FR-006** Require evidence for every exclusion. A duplicate exclusion
  must reference a verified SHA-256 equivalence group and a retained
  occurrence in that group. An unnecessary-file exclusion must reference the
  applied deterministic classification rule and its evidence. Preserve
  context differences and sidecars as separate accounted occurrences.
- **FR-007** Validate every destination key deterministically. Reject
  absolute keys, empty or dot traversal components, control characters,
  invalid encoding, configured length violations and normalization or case
  collisions. Do not silently rename or merge conflicting mappings. Any
  conflict blocks manifest generation.
- **FR-008** Include counts and byte totals for source objects, logical
  occurrences, preserved operations, excluded occurrences, unresolved
  occurrences, compressed source bytes represented and expanded destination
  bytes. Include the planning cost assumptions and estimates with units and
  versioned basis, or explicitly state when an estimate is unavailable.
- **FR-009** Compute a cryptographic digest over canonical manifest content,
  excluding the digest field itself. Repeated generation from the same
  validated plan and evidence must produce byte-identical canonical content
  and the same digest. Changes to scope, destination, mappings, dispositions,
  evidence references or cost assumptions must change the digest.
- **FR-010** Store the manifest privately and immutably as a versioned
  artifact. Reuse a matching current version. A changed plan or supporting
  evidence creates a new version and invalidates prior manifest and
  approval references. Reject browser-supplied manifests or digests as
  authoritative input.
- **FR-011** Provide authenticated read-only review of the complete manifest
  with bounded pagination and summaries. Show evidence, exclusions, archive
  hierarchy, unresolved gaps, collisions and estimate assumptions. Render
  untrusted names safely. Do not allow conversational text to mutate the
  generated artifact.
- **FR-012** Expose the current manifest version, digest, completeness and
  blockers to SPEC-013. A manifest with unresolved occurrences or incomplete
  accounting must remain blocked from SPEC-010 approval. Resolving blockers
  requires a changed plan and a newly generated manifest.

## Non-functional and security requirements

- **NFR-001** Canonicalization, accounting, destination validation and digest
  calculation must be deterministic application code. Do not ask a model to
  generate or modify canonical manifest data.
- **NFR-002** Bound manifest occurrence count, serialized size, memory, disk,
  generation time and review page size. Fail visibly without partial output
  presented as complete. Persist atomically and verify checksums on reload.
- **SEC-001** Apply all [mandatory guardrails](../GUARDRAILS.md), especially
  GR-001–006, GR-020–041, GR-054–062, GR-063–078, GR-079–085, GR-103–112
  and GR-113–129. Keep credentials and raw payloads out of the artifact.
- **SEC-002** Preserve source immutability. Manifest generation and review
  must not call write, delete, copy, multipart, bucket-provisioning or IAM
  operations. No destination requests are needed to produce the manifest.
- **SEC-003** Protect manifest files and routes with existing local state
  permissions, authentication, scope binding, backend validation and
  untrusted-output rendering. Exclude manifests and private inventory from
  version control.
- **SEC-004** Do not treat manifest generation, digest creation or user
  conversation as approval. Approval is exclusively governed by SPEC-010.

## Acceptance criteria

Use synthetic saved plans, inventories and mocked services. Run direct
backend and browser tests with no live cloud writes.

- **AC-001** Attempt generation with each missing, stale, corrupt or
  incomplete prerequisite. Verify backend rejection and an actionable
  workflow blocker with no manifest or destination operation.
- **AC-002** Generate from a mixed inventory containing standalone objects,
  nested archives, packaged documents, repeated names, unknown types and
  unresolved entries. Verify each source object and occurrence appears
  exactly once with stable provenance and correct archive accounting.
- **AC-003** Exercise each supported operation. Verify archive containers
  never become copy operations, and exclusions include their required
  evidence, rationale and retained equivalent where applicable.
- **AC-004** Submit traversal, malformed, overlong and colliding destination
  keys through direct requests and hostile plan data. Verify rejection
  before artifact creation and preserve every conflicting occurrence.
- **AC-005** Generate the same manifest twice and compare canonical bytes
  and digest. Change one scope, mapping, disposition, evidence reference or
  assumption at a time and verify the digest changes.
- **AC-006** Restart and reload a private manifest, corrupt its data, change
  source or plan evidence and regenerate. Verify integrity checks, isolation,
  invalidation and deterministic versioning.
- **AC-007** Verify totals reconcile across all source objects, logical
  occurrences, operations, exclusions, compressed source bytes and expanded
  destination bytes. Check unavailable cost estimates are explicitly marked.
- **AC-008** Exercise artifact, memory and page limits. Verify safe bounded
  failure and no partial manifest reported as complete.
- **AC-009** Inspect rendered browser output and local files with synthetic
  hostile names and credential markers. Verify safe rendering, private
  storage and absence of credentials and raw contents.
- **AC-010** Verify manifest generation cannot approve, execute, mutate
  either bucket or be altered by model output. Confirm SPEC-010 receives
  only the current immutable digest and bound scope.
- **AC-011** Run relevant regression, security and browser tests with
  synthetic services and record evidence in specs/DELIVERY.md.

## Out of scope

Human approval, destination writes, archive extraction during migration,
conflict resolution, provisioning, IAM changes, integrity reconciliation
and completion reporting belong to SPEC-010 through SPEC-012. SPEC-009
creates a precise proposal only.
