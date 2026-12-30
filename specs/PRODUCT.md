# Product Specification

## Product Vision

Cloud Storage Container Organiser is an agentic application
for investigating, analysing and reorganising cloud storage
containers and their contents.

The goal is to investigate an existing S3 bucket and create
a new, logically organised S3 repository containing everything
worth preserving, without unnecessary duplication, archives
or redundant system-generated files.

The destination repository must contain individual,
directly accessible files organised into a meaningful
logical structure.

The original source bucket must remain unchanged.

## Product Objectives

- Understand the contents and structure of an existing
  storage repository.
- Investigate the logical contents of archives.
- Extract and consolidate archived content.
- Identify duplication across standalone and archived files.
- Identify unnecessary files and organisational problems.
- Determine what should be preserved.
- Develop an evidence-based reorganisation plan.
- Allow the user to review and approve preservation and
  organisational decisions.
- Populate a new, logically organised, archive-free
  storage repository.
- Verify the completeness and integrity of the migration.

## Scope

Amazon S3 is the initial supported cloud storage provider.

The application will initially run locally and provide a
browser-based user interface.

The application must support storage repositories containing
mixed content, including:

- Documents.
- Photographs.
- Videos.
- Audio files.
- Archives.
- Historical backups.
- Application-generated files.
- Operating system artefacts.
- Other known and unknown file types.

The fundamental unit of investigation, classification,
duplicate detection and reorganisation is the logical file,
regardless of whether it exists as a standalone S3 object
or within one or more archives.

## Product Capabilities

### Mission workflow

- **PR-001** Require an existing source bucket and a distinct, existing
  destination bucket before starting the web application. Fail closed if
  identity, access or other required prerequisites cannot be established.
- **PR-002** At startup and after each action, determine whether current
  evidence proves completion against the product success criteria. Otherwise
  resume the next permitted step or explain exactly what blocks it.
- **PR-003** Provide the full workflow through the browser. Require a
  current scan and evidence-based AI assessment before planning. Enforce
  prerequisites in the backend. Guide the conversation towards resolving
  evidence gaps and human decisions without requiring users to devise prompts.
- **PR-004** Preserve validated mission progress independently of chat
  history. Reuse evidence only within its valid scope and invalidate
  dependent decisions and approvals when supporting inputs change.
- **PR-005** Require working model access and available API quota for
  model-dependent steps. Disclose costs and data sharing before use.
  Deterministic operations and review of verified results must remain
  independent of model billing.
- **PR-006** At every web launch after mandatory local and bucket checks,
  report provider readiness before investigation begins, even when a scan
  comes first. Explicitly tell the user when the provider confirms no API
  credit remains. State separately whether startup can proceed and whether
  the mission can finish without credit. Name the first affected mandatory
  step, why it needs model access and how to restore access. If no required
  step needs the model, make clear that credit does not block completion.
  Never infer an empty balance from a generic quota or network error.

See [SPEC-013](013-mission-workflow/spec.md) for startup, recovery and
workflow acceptance criteria.

### Conversational Interaction

Provide an interactive conversational interface through which
the user can direct investigations, ask follow-up questions,
review findings and refine reorganisation plans.

The agent must actively investigate the storage repository
rather than merely summarising a static assessment report.

The agent must be able to request additional evidence,
investigate specific areas of the repository and refine
its conclusions based on investigation results.

The application must maintain relevant conversational
and investigation context across multiple interactions.

The agent must distinguish measured facts, verified findings,
inferences and unresolved uncertainties.

### Storage Discovery and Investigation

Discover and analyse:

- Objects and logical folder structures.
- File types, sizes and modification dates.
- Storage utilisation and distribution.
- Archives and historical backups.
- Organisational inconsistencies.
- Potential duplication.
- Unnecessary files.
- Unclassified and potentially problematic content.

Allow the user and agent to progressively investigate
specific areas of the repository.

Distinguish physical S3 objects from logical files
contained within archives.

Maintain the provenance of discovered files, including
their original object keys, paths and archive hierarchies.

Explicitly identify incomplete investigations and
limitations affecting the reliability of findings.

### Archive Investigation and Extraction

Archives are source containers, not destination storage
objects.

The application must investigate and extract the logical
contents of archives, including nested archives.

The destination storage repository must not contain
archive containers.

Initial archive format support must include ZIP and ZIP64,
with subsequent support for:

- TAR.
- GZIP.
- TAR.GZ.
- 7-Zip (7z).
- RAR.
- Other archive formats identified during storage discovery.

Archive investigation must support:

- Identification of archive formats.
- Enumeration of contained files and directories.
- Inspection of available file metadata.
- Recursive investigation of nested archives.
- Identification of compressed and uncompressed sizes.
- Identification of duplicate files within and across
  archives.
- Identification of duplication between archived and
  standalone files.
- Identification of unnecessary files within archives.
- Identification of overlapping directory structures.
- Identification of unique content within historical
  backups.
- Selective extraction of files approved for preservation.
- Preservation of original file metadata where practical.

Extracted files must participate in the same inventory,
classification, duplicate detection and reorganisation
processes as standalone files.

Large archives must be investigated efficiently without
unnecessarily downloading or extracting their entire
contents.

Where supported by the archive format, use selective
access to archive metadata and individual entries.

Archive formats requiring sequential processing must
be handled within explicit resource consumption limits.

Archive investigation and extraction must comply with
mandatory security and resource consumption guardrails.

Encrypted, corrupted, unsupported or partially investigated
archives must be explicitly identified.

Unresolved archive contents must prevent the migration
from being considered complete.

Archives must not be silently omitted or copied intact
to the destination as a fallback.

Every archive and its logical contents must be accounted
for in the migration manifest.

The application must distinguish archive containers from
document and application file formats that internally use
archive or compression technologies.

For example, DOCX, XLSX and PPTX documents must remain
intact as individual documents rather than being extracted
into their internal components.

The original archives must remain unchanged in the
source storage repository.

### Duplicate Detection

Duplicate detection must operate across the logical
contents of the storage repository, independently of
how files are physically stored.

Identify potential duplication:

- Between standalone files.
- Between files within the same archive.
- Between files in different archives.
- Between standalone files and archived files.
- Between files within nested archives.
- Between entire archives.
- Across logical folder structures.
- Across historical backups and snapshots.

Identify both complete and partial overlap between
archives, backups and directory structures.

Files with identical contents must be identifiable even
when they have different names, paths, modification dates
or archive compression formats.

Files with identical names must not be assumed to contain
identical content.

Distinguish suspected duplicates from verified duplicates.

Use deterministic content verification before treating
files as equivalent for migration exclusion purposes.

Filename, file size, ETag or archive CRC values alone
must not constitute proof of identical content.

Preserve the provenance of duplicate content, including
its original storage object, archive hierarchy and path.

Identify potentially valuable differences between
otherwise substantially duplicated backups.

The application must not exclude the contents of an
entire archive or backup merely because most of its
contents are duplicated.

Where identical content has meaningful differences in
associated metadata or organisational context, those
differences must be accounted for before consolidation.

Calculate potential storage savings while distinguishing
physical storage consumption from logical uncompressed
content sizes.

### Unnecessary File Detection

Identify redundant system-generated files, including
`.DS_Store` and `Thumbs.db`.

Investigate unnecessary files across both standalone
and archived content.

Use configurable, deterministic classification rules.

Distinguish confidently classified unnecessary files from
uncertain candidates.

Record the evidence and classification rules supporting
proposed exclusions.

Preserve potentially valuable metadata and sidecar files
unless their exclusion is explicitly authorised.

Hidden files must not automatically be classified as
unnecessary.

Unnecessary files may be excluded from the destination
repository but must not be deleted from the source.

### Storage Exploration

Provide an interactive view of the storage repository,
including logical folders and supported archive contents.

Support navigation, searching, filtering and inspection
of investigation findings.

Allow the user to explore archive contents as logical
folder structures.

Provide visibility into:

- Standalone files.
- Archived files.
- Nested archives.
- Storage utilisation.
- Suspected duplicates.
- Verified duplicates.
- Unnecessary files.
- Unique content.
- Unclassified content.
- Unresolved investigation findings.

Allow the user to understand the evidence supporting
organisational and preservation decisions.

### Reorganisation Planning

Develop an evidence-based target storage structure.

Do not assume a predefined organisational hierarchy.

Allow the agent and user to iteratively develop and refine
the proposed structure based on the actual repository
contents.

The target structure must consolidate standalone and
archived content into a single, logically organised,
archive-free repository.

Identify:

- Proposed destination folders and naming conventions.
- Standalone files to preserve.
- Archive contents to extract and preserve.
- Unique content from historical backups.
- Verified duplicate files to exclude.
- Unnecessary files to exclude.
- Naming conflicts.
- Unclassified content.
- Unresolved archive contents.
- Unresolved preservation decisions.
- Estimated destination storage requirements and costs.

Different files with identical names must not overwrite
one another.

The proposed organisation must account for meaningful
file metadata, historical context and relationships
between files.

The application must explain the evidence and rationale
supporting its recommendations.

The application must not assume that archive extraction
and duplicate elimination will necessarily reduce total
storage consumption.

Storage estimates must account for the difference between
compressed source storage and uncompressed destination
storage.

### Migration Manifest

Produce a human-readable and machine-readable migration
manifest defining the exact proposed migration.

Account for every source object and every discovered
logical file contained within archives, including nested
archives.

Define explicit source-to-destination mappings and
exclusion decisions.

Each migration operation must identify:

- The source storage object.
- The archive hierarchy and entry, where applicable.
- Source identity and available integrity information.
- The proposed destination object key, where applicable.
- The proposed operation.
- Supporting evidence.
- The reason for preservation or exclusion.

Supported migration operations must include:

- Copying standalone files.
- Extracting and copying archived files.
- Excluding verified duplicate files.
- Excluding unnecessary files.
- Recording explicitly approved exclusions.
- Identifying unresolved items requiring review.

Archive containers must be accounted for as source
containers rather than copied as destination objects.

Every archive exclusion must be supported by an accounting
of its logical contents.

No source content may be silently omitted.

The manifest must be sufficiently precise to support
deterministic execution without requiring further LLM
reasoning.

### Human Review and Approval

Allow the user to inspect, refine and approve the exact
migration manifest before execution.

Provide visibility into:

- The proposed destination structure.
- Source-to-destination mappings.
- Archive extraction decisions.
- Duplicate exclusions.
- Unnecessary file exclusions.
- Supporting evidence.
- Unresolved preservation decisions.
- Estimated storage consumption and migration costs.

Approval must apply to a specific, immutable version
of the manifest and its designated source and destination
storage containers.

Changes to an approved manifest must invalidate its
approval.

Unresolved preservation decisions must prevent execution
of the affected migration plan.

The runtime agent must not independently authorise
migration execution.

### Migration Execution

Execute the approved migration manifest into a new,
explicitly designated S3 destination bucket.

The destination bucket is initially provisioned separately
from the application.

Support:

- Copying standalone files.
- Extracting and copying archive contents.
- Recursive extraction of nested archives.
- Consolidation of overlapping historical backups.
- Excluding approved verified duplicates.
- Excluding approved unnecessary files.
- Progress reporting.
- Cancellation.
- Recovery from partial failures.
- Resumption without unnecessary repeated transfers.

The migration must extract approved archive contents
into individual destination objects.

Archive containers themselves must not be copied into
the destination repository.

The migration executor must execute only operations
contained in the approved manifest.

Migration execution must be deterministic, auditable
and idempotent.

The application must detect relevant source changes
that invalidate approved migration operations.

Existing destination objects must not be overwritten.

The original source repository must remain unchanged
throughout migration execution.

### Migration Verification

Verify that the approved migration has been executed
correctly and completely.

Reconcile:

- Successfully copied standalone files.
- Successfully extracted archive entries.
- Approved duplicate exclusions.
- Approved unnecessary file exclusions.
- Other explicitly approved exclusions.
- Accounted-for source archive containers.
- Failed or incomplete operations.
- Unresolved source content.
- Destination storage utilisation.
- Actual storage savings or increases.

Verify the integrity of preserved content.

Verify that every excluded duplicate has a corresponding
successfully migrated and verified equivalent.

Verify that all archive contents approved for preservation
exist as individual destination objects.

Verify that the destination repository contains no
archive containers.

Verify that the destination repository conforms to the
approved migration manifest.

Produce a final migration reconciliation report.

The migration must not be reported as complete while
mandatory verification requirements remain unsatisfied.

## Human and Agent Responsibilities

The agent investigates, analyses, recommends and plans.

The human reviews evidence, resolves uncertainties and
approves preservation and migration decisions.

Deterministic software executes and verifies the approved
migration.

The runtime agent must not independently authorise
migration execution.

The application must not rely on LLM judgement alone
to establish content equivalence, enforce security
constraints or verify migration integrity.

## Security and Safety

All capabilities must comply with the mandatory security
and safety requirements defined in
[GUARDRAILS.md](GUARDRAILS.md).

Security constraints must be technically enforced rather
than relying solely on model instructions.

Source storage access must remain read-only.

Destination write access must be restricted to the
explicitly designated destination repository.

Archive investigation and extraction must be protected
against malicious or malformed archive contents and
excessive resource consumption.

File contents, filenames, archive entries and metadata
must be treated as untrusted data rather than instructions
to the agent.

## Resource Consumption and Cost

- **PR-007** Separate bounded agent turns and conversation resources from
  long-running investigation work. Support progress, pause, cancellation
  and recovery from durable checkpoints. Bound individual network waits
  and local resource usage without limiting a scan to one in-memory batch.
- **PR-008** Maintain cumulative AWS and model cost estimates across
  sessions for an investigation. Use configurable USD budgets, disclose
  pricing assumptions and require explicit, scoped human approval before
  exceeding them. Granting more spend cannot override safety controls.

The application must operate within explicit resource
consumption limits.

Consider:

- S3 API requests.
- Network transfers.
- Local memory consumption.
- Local temporary storage consumption.
- Archive decompression and extraction.
- Content hashing.
- Model token consumption.
- Model provider costs.
- Migration costs.
- Destination storage costs.

Avoid unnecessary downloads, repeated investigation
and repeated content verification.

Provide visibility into estimated and actual resource
consumption where practical.

Resource limits must not result in silent omissions
or misleading claims of completeness.

## Auditability

Maintain an auditable record of:

- Investigation activities.
- Tool invocations.
- Measured facts and supporting evidence.
- Duplicate verification results.
- Unnecessary file classifications.
- Archive investigation and extraction decisions.
- Reorganisation recommendations.
- Migration manifest versions.
- Human approval decisions.
- Migration operations.
- Errors and incomplete operations.
- Verification and reconciliation results.

Audit information must support investigation of
application behaviour and verification of migration
decisions.

Sensitive information must be protected in accordance
with the mandatory security guardrails.

## Out of Scope

The following capabilities are outside the initial
product scope:

- Modification or deletion of source storage objects.
- Modification or deletion of source archives.
- Automatic deletion of source buckets.
- Autonomous migration without human approval.
- Automatic provisioning of cloud infrastructure.
- Automatic modification of IAM policies.
- Modification of preserved file contents.
- Support for cloud storage providers other than Amazon S3.
- Hosted multi-user deployment.

## Product Success Criteria

The product is successful when the user can investigate
an existing S3 repository, understand its logical contents,
develop and approve an evidence-based reorganisation plan,
and execute that plan into a new S3 repository.

The destination repository must:

- Contain all content approved for preservation.
- Be organised according to the approved migration plan.
- Contain individual, directly accessible files.
- Contain no archive containers.
- Contain no unnecessary verified duplicate files.
- Contain no approved redundant system-generated files.
- Preserve meaningful file metadata where practical.
- Preserve the integrity of migrated content.

All archive contents approved for preservation must
exist as individual, logically organised storage objects.

Duplication must be addressed across both standalone
and archived content, including historical backups
and nested archives.

Every source object, archive and logical file must
be accounted for.

Every preservation and exclusion decision must be
supported by evidence.

No migration may be considered complete while unresolved
archive contents remain unaccounted for.

The integrity and completeness of the migration must
be demonstrable.

The original source repository must remain unchanged.

## Feature Specifications

Individual capabilities are elaborated through feature
specifications using the convention:

`specs/NNN-feature-name/spec.md`

Feature specifications define functional requirements,
non-functional requirements, applicable security
requirements and testable acceptance criteria.

Implementation progress is maintained in
[DELIVERY.md](DELIVERY.md).
