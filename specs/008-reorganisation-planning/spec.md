# SPEC-008 · Evidence-based reorganisation planning

## Objective and dependencies

Develop and refine a destination organisation and file-level preservation
plan from current SPEC-007 exploration evidence. The plan prepares a new,
logically organised S3 repository while leaving source objects unchanged.
Depends on SPEC-007 and its SPEC-001–006 evidence. SPEC-009 owns deterministic
manifest generation. SPEC-010 owns formal approval. SPEC-008 must not write
to either bucket or claim migration completion.

## Functional requirements

- **FR-001** Enter planning only after current scan and assessment and expose
  the prerequisite status of archive inspection, duplicate verification,
  classification and exploration. Preserve partial results, but block any
  plan from being considered ready while required evidence is stale, missing
  or unresolved. Show the next permitted action and blocker.
- **FR-002** Build a proposed target folder structure from actual source
  content and user answers. Do not impose a fixed hierarchy. Explain each
  proposed folder, naming convention and grouping with bounded evidence and
  distinguish measured facts, verified findings, model recommendations and
  user-provided context.
- **FR-003** Account for every known logical file occurrence, including
  standalone files, archive entries, nested entries, packaged documents,
  unknown types and duplicate occurrences. Preserve stable source occurrence
  references, original path, archive ancestry, relevant metadata and current
  evidence status in planning records.
- **FR-004** Propose a destination mapping and disposition for each known
  occurrence. Supported dispositions are preserve as a standalone file,
  extract and preserve an archive member, exclude a verified duplicate,
  exclude a classified unnecessary file, or unresolved. Preserve is the
  default when evidence does not support an exclusion. Never exclude based
  only on name, size, ETag, archive CRC, model opinion or user answer.
- **FR-005** Permit iterative plan changes through agent suggestions and
  specific questions to the user. The agent or program prompts the user only
  when an answer is needed to resolve a concrete organisation, context or
  preservation question. State what the answer informs. Do not require
  routine confirmation of deterministic work or free-form prompt design.
  Keep answers as planning context and label them separately from storage
  evidence. A chat answer is not formal migration approval.
- **FR-006** Detect destination key collisions using the exact proposed
  mappings, including case or normalization collisions relevant to the
  destination key rules. Surface conflicting occurrences and require an
  explicit resolution in the plan. Never silently overwrite or merge files.
- **FR-007** Preserve metadata and relationships where practical. Surface
  meaningful differences in timestamps, names, paths, archive ancestry,
  sidecars and associated files when proposing consolidation. Do not treat
  byte-identical content as proof that associated metadata or context is
  interchangeable.
- **FR-008** Report all unresolved archive contents, unclassified files,
  uncertain unnecessary-file candidates, unverified duplicate candidates,
  missing evidence and unresolved user questions. Do not infer empty
  contents from unavailable evidence. Block plan readiness wherever an
  unresolved item prevents safe deterministic mapping or disposition.
- **FR-009** Estimate destination expanded bytes, source bytes represented,
  and destination storage and migration costs from documented configurable
  assumptions. Separate compressed source storage from expanded destination
  size. Explain that archive extraction, retained duplicates and metadata
  can increase destination consumption. Label estimates and assumptions.
- **FR-010** Show plan coverage totals by disposition, source type, archive
  status and evidence state. Distinguish a complete plan from a ready plan.
  A complete plan accounts for all known occurrences. A ready plan also has
  current required evidence, resolved conflicts and no blocking questions
  or unresolved decisions.
- **FR-011** Persist planning state privately and independently of chat
  history. Bind it to source bucket, prefix, destination and evidence
  revisions. On restart restore validated plan state. Source changes,
  rescan, archive retry, changed duplicate or classification evidence,
  destination changes or relevant rule changes must invalidate affected
  mappings and recommendations and any downstream manifest or approval.
- **FR-012** Expose the current planning status, evidence, blockers and next
  action to SPEC-013. Permit SPEC-009 manifest creation from a complete,
  current plan even when it contains unresolved dispositions. Such a
  manifest is reviewable but cannot advance to approval until blockers are
  resolved and a new ready plan is generated. Do not approve a manifest in
  SPEC-008.

## Non-functional and security requirements

- **NFR-001** Keep deterministic accounting, key validation, collision
  detection, size totals and cost arithmetic in application code. Model
  output may suggest structure or ask questions but cannot establish facts,
  verify duplicates or bypass plan validation.
- **NFR-002** Bound plan size, model context, question count, candidate
  mappings, computation time, memory, disk and cumulative model/AWS use.
  Stop safely and visibly on limits without silently dropping occurrences.
- **SEC-001** Apply all [mandatory guardrails](../GUARDRAILS.md), especially
  GR-001–006, GR-020–041, GR-054–062, GR-063–069, GR-070–085, GR-103–112
  and GR-113–129. Enforce prerequisites and every plan transition in the
  backend. Treat source data, user answers and model output as untrusted.
- **SEC-002** Do not perform source writes, destination writes, provisioning,
  IAM changes, archive extraction to user-controlled paths or migration.
  Planning may use only validated local evidence and the existing read-only
  investigation operations.
- **SEC-003** Keep credentials, raw object contents and unnecessary personal
  metadata out of prompts, logs, audit and browser errors. Apply existing
  provider disclosure and privacy controls before sending relevant names,
  paths, metadata, findings or user answers to a model.
- **SEC-004** Do not treat conversational content as formal approval. Do not
  let model output directly set an irreversible disposition or silently
  override a human answer, verified finding or security control.

## Acceptance criteria

Use synthetic inventories and mocked model and storage services. Exercise
the backend, restart behaviour and browser workflow. No live migration or
cloud writes are permitted.

- **AC-001** Attempt planning with each prerequisite missing, stale or
  incomplete. Verify the backend blocks readiness and presents a concrete
  next action while retaining reviewable evidence.
- **AC-002** Plan a mixed source with standalone files, nested archive
  entries, packaged documents, unknown files, repeated names and historical
  backup content. Verify every occurrence is accounted for with provenance
  and evidence state.
- **AC-003** Verify recommendations distinguish measured and verified facts,
  model suggestions and user context. Confirm unsupported exclusions are
  rejected and unresolved occurrences default to preserve or unresolved.
- **AC-004** Exercise an agent-raised question and a deterministic planning
  blocker. Verify each prompts for the specific needed answer, states its
  relevance, records the answer as context and resumes permitted work without
  asking the user to invent prompts or routinely approve completed work.
- **AC-005** Propose colliding destination mappings, including names that
  differ only by configured normalization. Verify both occurrences remain
  visible and the plan cannot become ready until resolved.
- **AC-006** Exercise verified duplicates, uncertain classification,
  protected sidecars and metadata differences. Verify exclusion rules,
  context display and no whole-archive exclusion based on partial overlap.
- **AC-007** Check byte totals and cost estimates for compressed archives,
  expanded contents, retained duplicates and exclusions. Verify assumptions
  and uncertainty are visible and arithmetic is deterministic.
- **AC-008** Restart, change source or destination, rescan, retry an archive,
  replace duplicate evidence and change classification rules. Verify only
  valid unaffected plan state is reused and dependent state is invalidated.
- **AC-009** Attempt direct requests and hostile model output to bypass
  prerequisites, set unsupported dispositions, collide keys or initiate
  writes. Verify backend rejection and no storage mutation.
- **AC-010** Exercise plan, model, disk and execution limits and incomplete
  evidence. Verify visible blockers and that no occurrence is silently
  omitted from accounting.
- **AC-011** Verify only a complete, current plan can be passed to SPEC-009.
  A plan may be incomplete in readiness because it contains unresolved
  dispositions or questions; its manifest remains reviewable and cannot
  advance to approval until those blockers are resolved. Verify SPEC-008
  cannot create formal approval or perform a destination write.
- **AC-012** Run relevant regression, negative and browser tests with
  synthetic services and record evidence in specs/DELIVERY.md.

## Out of scope

Deterministic manifest format and digest, formal human approval, destination
execution, archive extraction for migration, reconciliation, cloud
provisioning and IAM changes belong to later specifications. SPEC-008 does
not make source changes or claim migration success.
