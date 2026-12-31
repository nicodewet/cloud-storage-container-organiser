# SPEC-003 · ZIP and ZIP64 investigation

## Objective and dependencies

Extend [SPEC-002](../002-logical-inventory/spec.md) and the SPEC-013 web
workflow to inventory files inside ZIPs before whole-object comparisons.

## Functional requirements

- FR-001 After assessment, offer explicit ZIP inspection for ZIP and ZIP64
  name candidates. Use source-bound byte ranges, validate structure and
  account for every request. No model or migration operation is required.
- FR-002 Inventory directory records, original relative names, source identity,
  parent and entry position, compressed and expanded sizes, timestamps,
  methods, CRC and coverage. Preserve duplicate names as distinct entries.
- FR-003 Recursively inspect nested ZIP candidates. Provide bounded selective
  reads for stored and deflated files. Validate local headers, length and CRC
  on extraction. Leave ordinary file payloads unread during indexing.
- FR-004 Persist completed root results, resume at the first unfinished root,
  invalidate on source change and clear on rescan. Show progress, file types,
  sizes, unopened entries and reasons for incomplete coverage.
- FR-005 Preserve packaged documents and application bundles. Report
  encryption, unsupported methods and formats, malformed data, unsafe paths,
  special entries, failed integrity checks and exhausted limits explicitly.

## Non-functional and security requirements

- NFR-001 Enforce bounded ranges, directory size, entry count, path length,
  nesting, compression ratio, expanded bytes, disk, elapsed time and existing
  cumulative AWS spend controls. Pause and cancellation must stop new reads.
- SEC-001 Apply all [guardrails](../GUARDRAILS.md), particularly GR-042
  through GR-053. Never create paths from entries, follow links, expose
  contents to a model or accept browser-supplied keys or offsets.
  No completion claim may rely on unresolved archive evidence.

## Acceptance criteria

- AC-001 Inspect synthetic ZIP and ZIP64 directories, including nested
  stored and compressed archives. Check provenance, selective ranges and CRC.
- AC-002 Exercise hostile paths, links, packages, encryption, malformed
  structures and resource limits. Verify visible incomplete coverage.
- AC-003 Exercise workflow ordering, approvals, pause, resume, restart,
  private evidence, source invalidation and browser results with fixtures.

## Out of scope

Global duplicate hashing (SPEC-005), alternate formats (SPEC-004), exhaustive
signature searches in unrelated objects, interactive entry search (SPEC-007)
and destination writes. Listing an entry does not verify its payload.
