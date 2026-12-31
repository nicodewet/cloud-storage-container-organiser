# SPEC-005 · Global logical duplicate verification

## Objective and dependencies

Use SPEC-002 and SPEC-003 evidence plus available SPEC-004 results to
compare logical files throughout a saved web investigation.

## Functional requirements

- FR-001 Group candidates by expanded size across pages, folders, archives
  and standalone objects, independent of names, ETags and compression.
  Compare SHA-256 over actual bytes. Never equate missing hashes.
- FR-002 Preserve every occurrence, source identity, archive ancestry,
  path and metadata. Identify complete and partial content overlap across
  directory trees, archives and backups, retaining differences and unique files.
- FR-003 Report verified sets, extra copies, logical savings, context
  differences and unresolved coverage separately from physical storage.
  No automatic retention, deletion or exclusion decision is permitted.
- FR-004 Present progress, pause, explicit resume and durable evidence.
  Reuse valid hashes, invalidate on source change and respect cost decisions.

## Non-functional and security requirements

- NFR-001 Bound indexing, overlap analysis and streaming work. Stop safely
  when limits prevent reliable coverage. Do not silently truncate evidence.
- SEC-001 Follow all guardrails including GR-042–062, GR-103–112 and
  GR-113–129. Never send payloads or individual matches to a model.

## Acceptance criteria

- AC-001 Verify same content under different names, nested sources and
  different pages. Reject same-sized differing bytes and invalid CRCs.
- AC-002 Exercise complete and partial overlap, unique files, provenance,
  metadata differences, savings and missing evidence.
- AC-003 Verify authenticated workflow order, pause, restart, cost controls,
  result display and invalidation using synthetic services.

## Out of scope

Perceptual matching, classification, planning, consolidation and migration.
