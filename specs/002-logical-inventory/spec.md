# SPEC-002 · Persistent logical inventory

## Objective and dependency

Extend [SPEC-013](../013-mission-workflow/spec.md) so users can see what
the saved S3 listing accounts for and what remains unexplored before
authorising further reads. Supply stable source records for SPEC-003.

## Functional requirements

- FR-001 Derive one root record per listed object from durable pages.
  Preserve exact source bucket, owner when known, region, key, size,
  ETag, modification time and storage class. Keep original paths and an
  explicit empty archive ancestry for roots. Bind record identity to
  observed source metadata independently of pagination and destination.
- FR-002 Distinguish folder markers, possible archives, packaged documents,
  media, other recognised files and unknown types. Keep empty files.
  Treat suffixes as hints. Record unresolved coverage explicitly.
- FR-003 Show counts and stored volume across all saved pages, including
  suspected ZIP volume and the limits of whole-object comparisons beside
  the action. Distinguish partial, pending recheck and stale inventories.
- FR-004 Support existing checkpoints. Rebuild summaries after restart.
  Reject corrupt evidence and prevent reuse of invalidated records.
  Retain cumulative AWS attempts, reserved downloads, model calls and
  estimated spending across restarts and rescans.

## Non-functional and security requirements

- NFR-001 Process one bounded page at a time for inventory reporting.
  Require no extra cloud requests, model calls or file downloads.
- SEC-001 Apply [all guardrails](../GUARDRAILS.md), including source
  immutability, private scoped storage, safe handling of untrusted names,
  resource bounds and GR-042. Expose only aggregates in the coverage UI.
  Neither a name nor an ETag proves format or identical content.

## Acceptance criteria

- AC-001 Reopen mixed multi-page evidence. Verify exact provenance,
  stable identities, changed metadata, markers, empty and unknown files,
  totals and missing archive coverage without exposing keys.
- AC-002 Verify partial coverage, isolation, corruption rejection, stale
  evidence invalidation, restart and rescan accounting and bounded paging.
- AC-003 Inspect the coverage UI and whole-object warning in Firefox
  with synthetic objects before any downloads.

## Out of scope

Archive entry discovery, signature validation and extraction start with
SPEC-003. Global hashing, interactive search and migration follow later.
