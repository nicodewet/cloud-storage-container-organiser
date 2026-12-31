# SPEC-004 · Additional archive formats

## Objective and dependencies

Extend SPEC-002 and SPEC-003 to investigate TAR, gzip, TAR.GZ, 7z and
RAR sources and nested containers using bounded sequential processing.

## Functional requirements

- FR-001 Offer explicit inspection for additional root archives and
  unresolved archive members of existing ZIP reports. Reuse the saved
  ancestry and condition every S3 read on the source identity.
- FR-002 Identify formats from data. Preserve provenance, paths, sizes,
  metadata, directory records and integrity evidence for logical files.
  Inspect nested archives recursively and keep packaged documents intact.
- FR-003 Hash regular entries as they are decoded. Reuse verified evidence
  in SPEC-005. Report unsupported formats, unsafe entries, failed integrity,
  encrypted archives and limits as gaps. Never infer that a gap is empty.
- FR-004 Save completed reports privately. Resume unfinished work on
  explicit action and invalidate reports when their source changes.
- FR-005 Allow explicit retries of failed additional archive reports alone.
  Preserve successful evidence. Invalidate derived comparisons and expose
  fixed failure categories. Independently check available RAR header and
  file CRCs. Leave unverifiable contents unresolved.

## Non-functional and security requirements

- NFR-001 Bound input, elapsed time, memory, name and entry counts, depth,
  ratio and aggregate decompression. Apply existing request and cost controls.
- SEC-001 Apply all guardrails, particularly GR-035–053 and GR-103–112.
  Never create files from entry names, execute entries or follow links.
  Keep contents and individual entry names out of models and audit logs.

## Acceptance criteria

- AC-001 Exercise synthetic TAR, gzip, TAR.GZ, 7z, RAR and nesting.
- AC-002 Reject malformed, unsafe, linked and over-limit input visibly.
- AC-003 Verify restart, guided inspection of an existing nested candidate
  and downstream reuse without a duplicate S3 download.
- AC-004 Check damaged RAR4 and RAR5 payloads, diagnostic categories,
  failed-only retry, persistence and comparison after recovery.

## Out of scope

Password recovery, multi-volume assembly, unlimited sequential downloads,
destination writes and extraction to user-controlled filesystem paths.
