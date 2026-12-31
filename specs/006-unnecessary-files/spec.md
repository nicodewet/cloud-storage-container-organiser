# SPEC-006 · Unnecessary file classification

Identify likely disposable files for review while preserving all content.
Depends on SPEC-002 and SPEC-003. The guided workflow reuses the logical
inventory from SPEC-004 and SPEC-005.

- FR-001 After comparison, classify each known standalone and archive file
  occurrence once. Preserve duplicate paths. Report partial coverage and
  unresolved RARs explicitly. Never infer contents or retry during classification.
- FR-002 Let users enable or disable built-in Finder, Windows thumbnail,
  temporary and empty file rules. Protect known metadata and sidecars first.
  Recognise exact cache basenames with plausible sizes as likely system files.
  Send atypical matches, temporary names and empty files to human review.
  Keep unmatched files. Hidden status alone has no effect.
- FR-003 Persist versioned settings, category totals, sizes and evidence
  linked to occurrence references. Offer paginated local review of findings.
  Invalidate results when comparison evidence is replaced or stale.
- NFR-001 Apply GR-063 through GR-069 and existing checkpoint, resource,
  authentication and untrusted display controls. Use no LLM or payload reads.
  Existing source listing validation still applies.
- AC-001 Synthetic tests distinguish protected, likely, uncertain and
  unmatched names, including hidden files and disabled rules.
- AC-002 Tests account for archive ancestry and repeated occurrences and
  keep unreadable RAR coverage unresolved without further downloads.
- AC-003 Verify guided ordering, input validation, bounded review, restart,
  replacement and invalidation. Exercise the guided UI in Firefox.

Exclusions, final retention decisions, migration and deletion are out of scope.
