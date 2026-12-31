# SPEC-007 · Interactive storage exploration

## Objective and dependencies

Provide authenticated interactive exploration that gives the guided
investigation the evidence and answers needed to plan a new, logically
organised S3 repository. Build on SPEC-001, SPEC-003, SPEC-005 and SPEC-006,
using SPEC-002 inventory and available SPEC-004 archive evidence. SPEC-007
supplies the exploration and question loop. SPEC-008 owns target structure
and preservation or exclusion planning.

## Functional requirements

- **FR-001** Offer an authenticated exploration view from the guided workflow
  after the applicable inventory and investigation results are available.
  Show the active source scope and evidence freshness and coverage. Keep the
  workflow's goal, next required action and blockers visible, including how
  current evidence contributes to planning an organised destination.
- **FR-002** Browse logical folders and their contents, including standalone
  objects, supported archive entries and nested archive contents. Preserve
  occurrence identity and provenance across repeated names and paths. Show
  parent archive ancestry and distinguish physical source objects from
  logical files. Do not treat packaged documents as containers.
- **FR-003** Search bounded saved evidence by logical path or name. Support
  case-insensitive substring matching and literal matching of user-provided
  text. Return matching occurrences with their locations and provenance.
  Search must not trigger listing, archive inspection, payload reads, hashing
  or model requests. Search results may be used by the agent in a separate
  conversational turn under FR-008 and FR-012.
- **FR-004** Filter and combine filters for source location or archive
  ancestry, file category/type, size range, standalone or archived status,
  duplicate status (suspected or verified), classification status
  (likely unnecessary, uncertain or unmatched), and unresolved coverage.
  Clearly define each filter and distinguish unavailable evidence from a
  negative result. Filters operate only on saved, validated evidence.
- **FR-005** Inspect a logical file occurrence and show available metadata,
  evidence references and findings. For duplicates, distinguish verified
  hash matches from suspected overlap and show occurrence context. For
  classification, show the applied rule and evidence. For unresolved items,
  show the recorded reason and any available retry or recovery action.
  Do not expose raw file contents or imply that unverified data was checked.
- **FR-006** Let the agent use validated aggregate and occurrence evidence
  to identify unanswered questions that materially affect understanding the
  source or preparing the destination plan. When an answer is needed from the
  user, ask a specific, contextual question in the conversation and explain
  briefly what decision or evidence it will inform. Do not require the user
  to discover a prompt or navigate search controls to advance the guided
  workflow. Deterministic unanswered prerequisites must also be surfaced as
  explicit questions or blockers with the relevant recovery action.
- **FR-007** Keep user involvement focused on answering questions raised by
  the agent or program. Do not require routine confirmation of completed
  deterministic work or make the user manually choose the next standard
  investigation step. Preserve answers as conversation context only unless
  a later specification defines a separately validated decision record.
- **FR-008** Provide the agent with bounded, relevant exploration evidence
  and its provenance, coverage and uncertainty when a question or follow-up
  needs it. The agent must distinguish measured facts, verified findings,
  inferences and unresolved questions, and connect its questions and answers
  to the evidence that informs later planning. Never treat a user answer as
  proof of storage contents or as formal approval.
- **FR-009** Show result totals, bounded pages, current page and whether
  additional results exist. Use stable ordering and occurrence identifiers
  so paging does not merge equal names or duplicate occurrences. Provide a
  clear empty result state and indicate partial, stale or incomplete source
  evidence in results.
- **FR-010** Keep exploration read-only. Actions offered from a result may
  navigate to an already-supported investigation or recovery action, subject
  to its existing workflow prerequisites, approvals and budgets. Exploration
  cannot classify anew, retry implicitly, change rules, declare equivalence,
  select content for retention or exclusion, or advance planning.
- **FR-011** Persist no separate copy of inventory or derived findings.
  Rebuild search results from validated mission evidence. On restart, source
  change, rescan, or invalidation of dependent evidence, reject stale query
  results and show the current coverage state. Isolate scopes and users.
- **FR-012** Keep deterministic search, filtering, browsing and inspection
  independent of model availability. When the agent needs evidence to form a
  useful question or answer, it may use existing model capabilities under
  the SPEC-001 and SPEC-013 disclosure, privacy, usage and provider controls.
  This is a distinct model-mediated conversation operation, not part of
  executing a search or rendering its results. Do not send raw file contents
  or more individual metadata than needed.

## Non-functional and security requirements

- **NFR-001** Bound query length, filter count, page size, result count,
  execution time and memory. Use indexed or streaming access where practical.
  Stop safely when limits are reached and label partial results. Do not
  silently omit matches.
- **NFR-002** Keep result ordering deterministic for the same validated
  evidence and query. Use exact logical occurrence identity, not filename
  alone, for selection, paging and detail lookup.
- **SEC-001** Apply all [mandatory guardrails](../GUARDRAILS.md), especially
  GR-001–006, GR-020–041, GR-042–053, GR-054–069, GR-103–112 and GR-113–129.
  Enforce authentication, scope binding, backend validation, private state,
  safe rendering and resource limits. Treat names and metadata as untrusted.
- **SEC-002** Search and detail endpoints must accept only validated query
  and occurrence references. Never accept client-supplied storage keys,
  archive offsets, object identity or evidence as authority to access storage.
  Never perform source writes or destination operations.
- **SEC-003** Do not place sensitive names, paths, query text, object keys,
  individual findings or credentials in audit events, logs or public errors.
  A separately initiated agent turn may receive only relevant bounded
  evidence after the existing SPEC-001 and SPEC-013 provider disclosure and
  budget controls. Keep user-visible results within the authenticated UI.

## Acceptance criteria

Use synthetic saved inventories and mocked services. Exercise both direct
backend requests and the browser UI without live AWS or model services.

- **AC-001** Browse a multi-page synthetic inventory containing standalone
  objects, nested ZIP and additional-format entries, repeated names and
  packaged documents. Verify folder navigation, occurrence identity,
  ancestry and physical-versus-logical distinctions.
- **AC-002** Search exact and substring terms with mixed case and special
  characters. Verify only matching occurrences are returned, literal query
  handling, stable ordering, bounded paging, empty results and no additional
  storage or model calls.
- **AC-003** Combine each supported filter with search and with other
  filters. Verify boundary sizes, categories, locations, archive ancestry,
  duplicate states, classification states and unresolved evidence. Confirm
  missing or stale evidence is presented as unavailable or incomplete.
- **AC-004** Inspect examples of standalone files, nested archive entries,
  verified and suspected duplicates, likely and uncertain classifications,
  and unresolved archives. Verify provenance and supporting evidence are
  shown without payload disclosure or unsupported claims.
- **AC-005** Attempt malformed, oversized, forged and out-of-scope queries
  and references directly. Verify rejection before storage access, bounded
  handling, no cross-scope disclosure and safe rendering of hostile names.
- **AC-006** Restart, rescan, change scope and invalidate archive,
  duplicate or classification evidence. Verify results are rebuilt from
  current evidence, stale references are rejected, and unrelated valid
  evidence remains available when applicable.
- **AC-007** Use exploration from the guided workflow. Verify existing
  recovery actions remain gated by their prerequisites and approvals,
  exploration itself performs no implicit work, and it does not advance
  planning or alter classification or retention decisions.
- **AC-011** Exercise a guided investigation with both an agent-raised
  question and a deterministic missing prerequisite. Verify each asks for
  the specific answer or action needed, explains its relevance, retains the
  answer as context, and resumes the next permitted step without requiring
  the user to invent a prompt or manually select routine workflow stages.
  Verify answers do not establish facts, preservation decisions or approval.
- **AC-012** Verify exploration evidence supplied to the agent is bounded,
  relevant and accompanied by coverage and uncertainty. Confirm questions
  and follow-up answers can refer to that evidence and that provider
  disclosure and usage controls apply.
- **AC-008** Exercise configured result and execution limits. Verify visible
  partial coverage, deterministic paging and no silent result truncation.
- **AC-009** Inspect browser traffic, logs, audit events and provider
  captures using synthetic sensitive markers. Verify no credentials,
  object keys, query text, individual paths or raw contents are disclosed
  outside the authenticated local result view.
- **AC-010** Run the existing regression suite and feature checks with
  synthetic fixtures. Record browser verification and relevant test output
  in specs/DELIVERY.md.

## Out of scope

Changing inventory, archive inspection, hash verification, classification
rules, preservation or exclusion decisions, reorganisation planning,
manifest generation, approval, destination access and migration are outside
this feature. SPEC-007 does not produce the destination plan. Search does
not discover evidence that has not already been saved by an applicable
investigation capability.
