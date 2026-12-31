# Mandatory Security and Safety Guardrails

## Purpose

This document defines mandatory security, safety and
operational constraints for Cloud Storage Container Organiser.

These guardrails apply to all feature specifications,
application components, runtime agents, tools and
migration operations.

Security guardrails must be enforced through technical
controls rather than relying solely on LLM instructions.

The application must fail safely when compliance with
a mandatory guardrail cannot be established.

## 1. Source Storage Protection

- GR-001: The source storage container must remain read-only.
- GR-002: The application must not modify, overwrite,
  rename or delete source objects.
- GR-003: The application must not modify source object
  metadata, tags, permissions or storage classes.
- GR-004: The application must not modify source bucket
  configuration or access policies.
- GR-005: Source protection must be enforced through AWS
  permissions and application-level controls.
- GR-006: Source archives must remain unchanged throughout
  investigation, extraction and migration.

## 2. Destination Storage Protection

- GR-007: Destination write access must be restricted to
  an explicitly designated destination storage container.
- GR-008: The source and destination storage containers
  must be distinct.
- GR-009: Existing destination objects must not be overwritten.
- GR-010: Destination objects must not be deleted by the
  runtime agent or migration executor.
- GR-011: Destination writes must correspond to operations
  in an explicitly approved migration manifest.
- GR-012: Archive containers must not be written to the
  destination repository.
- GR-013: Destination object creation must be protected
  against concurrent writes and naming collisions.

## 3. AWS Access and Permissions

- GR-014: All AWS access must follow the principle of
  least privilege.
- GR-015: Investigation and migration execution must use
  separate permission scopes.
- GR-016: Investigation tools must not have destination
  write permissions.
- GR-017: The application must use temporary AWS credentials
  wherever practical.
- GR-018: The application must not create or delete buckets,
  modify IAM policies or provision cloud infrastructure.
- GR-019: AWS operations must be explicitly permitted and
  restricted to the configured storage scope.
- GR-020: AWS credentials must never be exposed to the
  runtime agent, model provider or browser.

## 4. Runtime Agent Isolation

- GR-021: The runtime agent must only access explicitly
  registered and permitted tools.
- GR-022: The runtime agent must not have arbitrary shell,
  filesystem, network or AWS API access.
- GR-023: Tool inputs must be validated independently of
  the runtime agent.
- GR-024: Tool implementations must enforce their own
  security and resource consumption constraints.
- GR-025: The runtime agent must not grant itself additional
  permissions or modify its own security constraints.
- GR-026: The runtime agent must not bypass human approval
  or directly authorise migration execution.
- GR-027: Deterministic operations must not depend on
  unverified LLM-generated calculations or decisions.

## 5. Prompt Injection and Untrusted Data

- GR-028: Filenames, object keys, metadata, archive entries
  and file contents must be treated as untrusted data.
- GR-029: Instructions discovered within storage content
  must not be treated as application or agent instructions.
- GR-030: Untrusted data must not alter tool permissions,
  migration approvals or security guardrails.
- GR-031: Tool responses must use structured and bounded
  representations of untrusted data.
- GR-032: Prompt injection resistance must not rely solely
  on model instructions.
- GR-033: Files discovered during investigation must never
  be executed as programs or scripts.

## 6. Privacy and Confidentiality

- GR-034: Credentials, API keys, tokens and other secrets
  must never be included in model prompts, conversational
  context or tool responses. Model provider credentials
  may only be transmitted to their intended provider
  through the authorised authentication mechanism.
- GR-035: Raw file contents must not be transmitted to
  model providers without explicit human authorisation.
- GR-036: Sensitive metadata transmitted to model providers
  must be minimised.
- GR-037: The user must be informed about what information
  may be transmitted to external model providers.
- GR-038: Credentials must not be exposed through logs,
  reports, error messages or browser responses.
- GR-039: Personal storage inventories, assessment reports,
  migration manifests and runtime state must not be
  committed to version control.
- GR-040: Locally stored sensitive information must be
  protected against unauthorised access.
- GR-041: Temporary files containing personal data must
  be securely managed and removed when no longer required.

## 7. Archive Investigation and Extraction

- GR-042: Archive formats must be identified using available
  format evidence rather than relying solely on extensions.
- GR-043: Archive entry paths must be validated before
  extraction or destination object creation.
- GR-044: Archive path traversal must be prevented.
- GR-045: Archive entries must not escape authorised local
  temporary storage locations or destination prefixes.
- GR-046: Symbolic links, hard links, device files and
  other special entries must not be followed or created
  without explicitly supported safe handling.
- GR-047: Archive extraction must enforce decompression
  size, compression ratio and resource consumption limits.
- GR-048: Recursive archive investigation must enforce
  nesting depth and cumulative resource limits.
- GR-049: Encrypted, malformed, corrupted and unsupported
  archives must be explicitly identified.
- GR-050: Archive processing failures must not result in
  silent content omissions.
- GR-051: Unresolved archives must not be copied intact
  to the destination as a fallback.
- GR-052: Archive entry integrity must be validated where
  supported by the archive format.
- GR-053: Document and application formats that internally
  use archive technologies must not be unintentionally
  decomposed into their internal components.

## 8. Duplicate Detection and Content Preservation

- GR-054: Suspected duplicates must be distinguished
  from verified duplicates.
- GR-055: Filename, size, modification date, ETag and
  archive CRC values alone must not establish content
  equivalence.
- GR-056: Duplicate exclusion must be supported by
  deterministic content verification.
- GR-057: LLM judgement alone must not establish that
  files are duplicates.
- GR-058: Duplicate provenance must be preserved.
- GR-059: Meaningful metadata and organisational context
  must be accounted for before duplicate consolidation.
- GR-060: Duplicate exclusion must not be considered
  successfully reconciled until an equivalent retained
  file has been migrated and verified.
- GR-061: An archive must not be excluded merely because
  most of its contents are duplicated.
- GR-062: Preserved file contents must not be modified
  during migration.

## 9. Unnecessary File Classification

- GR-063: Unnecessary file classification must use explicit,
  testable and configurable rules.
- GR-064: Classification decisions must include supporting
  evidence.
- GR-065: Hidden files must not automatically be classified
  as unnecessary.
- GR-066: Potentially valuable metadata and sidecar files
  must be preserved unless their exclusion is explicitly
  authorised.
- GR-067: Uncertain classifications must be presented
  for human review.
- GR-068: LLM judgement alone must not authorise the
  exclusion of potentially valuable content.
- GR-069: Unnecessary files must not be physically deleted
  from the source repository.

## 10. Migration Manifest Integrity

- GR-070: Every source object must be accounted for in
  the migration manifest.
- GR-071: Every discovered logical archive entry must
  be accounted for, including entries in nested archives.
- GR-072: Incomplete discovery must be explicitly identified.
- GR-073: Every preservation and exclusion decision must
  be recorded with supporting evidence.
- GR-074: Migration operations must identify their exact
  source and destination.
- GR-075: Destination object keys must be validated.
- GR-076: Conflicting destination mappings must prevent
  approval of the affected migration plan.
- GR-077: The manifest must be sufficiently precise for
  deterministic execution without further LLM reasoning.
- GR-078: Unresolved preservation decisions must prevent
  execution of the affected migration plan.

## 11. Human Approval

- GR-079: Migration execution requires explicit human
  approval.
- GR-080: Approval must apply to a specific immutable
  migration manifest.
- GR-081: Approval must be bound to the manifest's
  cryptographic digest and designated source and
  destination containers.
- GR-082: Changes to the manifest, source scope or
  destination must invalidate existing approval.
- GR-083: Approval must be enforced by the backend and
  migration executor.
- GR-084: The runtime agent must not approve its own
  recommendations or migration plans.
- GR-085: Conversational statements alone must not bypass
  the explicit migration approval mechanism.

## 12. Migration Execution

- GR-086: The migration executor must only execute
  explicitly approved manifest operations.
- GR-087: Migration execution must be deterministic.
- GR-088: Migration execution must be idempotent.
- GR-089: Relevant source identity and integrity information
  must be validated before and during migration as required.
- GR-090: Source changes that invalidate approved operations
  must prevent those operations from proceeding.
- GR-091: Failed and incomplete operations must be recorded.
- GR-092: Migration cancellation must prevent new operations
  from starting and safely handle in-progress operations.
- GR-093: Migration resumption must validate existing
  destination objects before treating operations as complete.
- GR-094: Recovery from failures must not require overwriting
  or deleting existing destination objects.
- GR-095: Archive extraction and migration must not result
  in silent data loss.

## 13. Migration Verification

- GR-096: Migrated content must undergo deterministic
  integrity verification.
- GR-097: Migration completion must require reconciliation
  against the approved manifest.
- GR-098: All approved preservation and exclusion decisions
  must be accounted for.
- GR-099: Every excluded verified duplicate must have a
  successfully migrated and verified equivalent.
- GR-100: Unresolved archive contents must prevent the
  migration from being reported as complete.
- GR-101: The destination repository must be verified
  to contain no archive containers.
- GR-102: Failed, incomplete or unverified operations
  must not be reported as successful.

## 14. Resource Consumption and Cost

- GR-103: AWS API requests must operate within explicit
  configurable limits.
- GR-104: Network transfers must operate within explicit
  configurable limits.
- GR-105: Local memory and temporary storage consumption
  must be bounded.
- GR-106: Archive decompression and extraction must be
  subject to cumulative resource limits.
- GR-107: Model token consumption and agent execution
  duration must be bounded.
- GR-108: Estimated migration costs and destination
  storage requirements must be presented before approval.
- GR-109: Resource limits must not be silently exceeded.
- GR-110: Increasing resource limits beyond approved
  thresholds requires explicit human authorisation.
  Automatic allocation within approved limits, including buffering a
  model response, requires no separate approval. It must never raise
  a ceiling or bypass spending, transfer or download controls.
- GR-111: Resource exhaustion must result in a safe and
  observable incomplete state.
- GR-112: Resource limits must not cause misleading
  claims of investigation or migration completeness.

## 15. Local Web Application Security

- GR-113: The web application must bind to localhost
  by default.
- GR-114: AWS and model provider credentials must remain
  exclusively within the backend.
- GR-115: Backend endpoints must validate all user and
  agent inputs.
- GR-116: The backend must protect against unauthorised
  requests from browsers and other local clients.
- GR-117: The backend must protect against cross-site
  request forgery and DNS rebinding where applicable.
- GR-118: Untrusted filenames, metadata and model responses
  must be safely rendered in the browser.
- GR-119: Frontend controls must not constitute the sole
  enforcement mechanism for security requirements.
- GR-120: Direct backend requests must not bypass migration
  approval or other mandatory guardrails.

## 16. Auditability and Observability

- GR-121: Security-sensitive operations must be auditable.
- GR-122: Tool invocations and their outcomes must be
  recorded.
- GR-123: Preservation and exclusion decisions must be
  traceable to supporting evidence.
- GR-124: Migration manifest versions and approval
  decisions must be recorded.
- GR-125: Migration operations and verification results
  must be recorded.
- GR-126: Security violations and resource limit violations
  must be observable.
- GR-127: Audit records must be protected against
  unauthorised modification.
- GR-128: Audit logging must not expose credentials or
  unnecessarily disclose sensitive personal information.
- GR-129: Auditability must not depend on access to
  private model reasoning or hidden chain-of-thought.

## 17. Verification of Guardrails

- GR-130: Critical guardrails must be verified through
  automated tests.
- GR-131: Security tests must include negative test cases
  demonstrating that prohibited operations are rejected.
- GR-132: Archive security tests must include malicious,
  malformed and resource-intensive archive fixtures.
- GR-133: Migration tests must verify approval enforcement,
  source protection, destination collision prevention,
  integrity verification and recovery behaviour.
- GR-134: Automated tests must use synthetic fixtures
  and mocked external services wherever practical.
- GR-135: Development and testing must not perform real
  migrations without explicit human authorisation.
- GR-136: A guardrail must not be reported as enforced
  without supporting implementation and verification
  evidence.

## Guardrail Governance

Guardrail identifiers are stable and must not be reused.

Feature specifications must reference applicable
guardrail identifiers.

New guardrails may be introduced as the application
evolves.

Existing guardrails must not be removed or weakened
without explicit human approval.

Implementation limitations must be documented rather
than concealed by modifying requirements.

Where a feature cannot comply with an applicable
mandatory guardrail, that feature must remain incomplete
or disabled until compliance can be established.