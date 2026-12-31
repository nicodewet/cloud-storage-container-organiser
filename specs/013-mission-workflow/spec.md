# SPEC-013 — Mission workflow and startup requirements

## Objective and dependencies

Guide the user from a configured source to a verified, organised destination.
Build on SPEC-001 and the existing inventory and assessment capabilities.
Deliver startup checks, workflow state and UI scan and assessment first.
SPEC-002 extends the saved evidence to the reusable logical inventory.
Integrate SPEC-003 through SPEC-012 as delivered. Until a required capability
exists, show where progress stops. Never simulate success.

## Functional requirements

### Startup and recovery

- **FR-001** Before opening a listener, validate required configuration,
  local state protection, audit availability, limits and AWS authentication.
  Require two explicitly configured, existing, distinct S3 buckets. Validate
  their identities and required read access using scoped, non-mutating checks.
  A different prefix in the same bucket is insufficient. Reject ambiguous
  identity, unavailable checks or denied access. Require no write credentials
  at startup. These requirements apply to the web application. Standalone
  CLI diagnostics cannot start or advance a mission.
- **FR-002** On failure, exit nonzero before serving the UI, starting an
  investigation or changing mission progress. Explain the failed prerequisite
  and remedy in the terminal without exposing secrets. Check local and bucket
  prerequisites before any model request.
- **FR-003** As the first workflow decision, determine whether the mission
  is complete. Load protected state bound to source identity, prefix and
  destination identity. Validate evidence and its freshness before relying
  on it. Distinguish a new mission from missing evidence in an existing one.
  Reject corrupt or ambiguous state. Isolate different scopes. Invalidate
  affected findings, plans, approvals and completion when inputs change.
  Preserve unaffected evidence and the audit trail.
- **FR-004** Only a current, successful SPEC-012 reconciliation for the
  approved manifest and scope establishes completion. Show its evidence
  and stop. Never infer success from a saved flag, a model response,
  an empty work queue or a completed transfer.
- **FR-005** After FR-001 and the completion decision, check model readiness
  on every web launch, including scan-first and completed missions. Before
  serving the UI or listing the inventory, disclose the provider and possible
  charges in the launcher. With valid settings, make one bounded synthetic
  request using the selected model. Send no mission data. Report missing
  settings without making a request. Success establishes current access only.
  If the next action requires a model and readiness fails, apply FR-002.
  Otherwise allow deterministic work and review with AI actions disabled
  until a successful recheck.
- **FR-006** Recheck prerequisites at transitions and before enabling model
  use during a running session. If access fails mid-session, stop affected
  work, preserve progress and show a safe retry path. Distinguish known
  credit, quota, throttling and configuration errors from unknown failures.
  Never silently skip assessment, change providers or increase limits.

### Guiding the investigation

- **FR-007** On launch and after every outcome, display the goal, scope,
  completed work, supporting evidence, outstanding requirements, blockers
  and next action. Automatically advance permitted work within disclosed
  scope and budgets. Present the initial scan and assessment controls
  before incurring investigation charges or sharing metadata. When user input, authorisation or a missing capability
  prevents progress, explain why and present the relevant action. Never
  require a free-form prompt to advance a standard step.
- **FR-008** Provide scan and assessment directly in the UI using shared
  backend capabilities. Show progress, coverage and measured findings.
  Reuse current evidence. Require a complete in-scope listing before
  accepting the baseline assessment, and a successful evidence-based AI
  assessment before planning. Record unresolved findings for investigation.
  Partial results remain available for review and recovery. Neither a
  report file nor an attempted run establishes success.
- **FR-009** Give the agent the current task, relevant evidence and gaps.
  Have it investigate missing facts, explain recommendations, ask targeted
  questions and return to the next outstanding requirement after follow-ups.
  Disclose metadata sharing before transmission. Keep human decisions
  distinct from suggestions and formal approval separate from chat.
- **FR-010** Enforce dependencies in the backend for all entry points.
  Track archive coverage, duplicates, classification and human decisions
  through planning and manifest generation. Require complete accounting
  and resolution of blockers before approval. Require current explicit
  approval and separate execution authority before migration. Revalidate
  before resumption. Always reconcile after execution.
- **FR-011** Persist evidence references, progress, pending decisions,
  usage and verification outcomes after each recoverable unit of work.
  Resume at the first unmet dependency without repeating valid work.
  A fresh conversation or restart clears private chat context as required
  by SPEC-001 FR-004. Restore validated mission evidence independently.
  Never replay chat as authorisation or reset mission usage on reconnect.

### Startup messages

- **FR-012** Print readiness prominently in the terminal and, if startup
  continues, show any failure persistently in the authenticated UI before
  the first action. For confirmed exhaustion, lead with the provider and
  **No API credit remaining.** Immediately explain the impact on startup
  and completion using validated mission state. Use the applicable message
  below, naming the actual next action and first required AI step.

  - **Scan next — You can scan, but you cannot finish the migration.**
    The scan reads S3 metadata without AI. Planning requires an AI
    assessment, which cannot run until API credit is restored.
  - **Assessment next — Startup stopped.** The next required step is
    AI assessment. Without credit the model cannot assess your inventory,
    so planning and migration are blocked. Your saved progress is intact.
  - **Only deterministic work remains — You can continue without credit.**
    No remaining required step uses AI. Approved transfers and verification
    can proceed without model access.
  - **Verified complete — No action required.** The migration has already
    been verified. You can review the results without API credit.

  State that AI conversation is unavailable in every case. Link to provider
  billing and explain how to add credit to the account that owns the key.
  Tell users to relaunch after a blocked startup or retry the check in an
  open session. Make clear when restoring credit is optional.

  For OpenAI, explain that ChatGPT billing is separate. For ambiguous quota
  errors say “API quota exhausted. Check API credit and spending limits.”
  Distinguish authentication, model access, throttling and connectivity
  failures. State whether startup stopped or which actions remain available.
  Never display credentials, raw provider errors or an inferred balance.

### Resumable investigation and costs

- **FR-013** Persist inventory pages, the next continuation token, measured
  counts and volume in protected local storage. Bound page, memory and disk
  use. A batch limit must not end the scan. Let users inspect subsequent
  batches with fresh chat context. Identify partial analyses and unknown
  cross-batch matches. Never equate a finished scan with verified migration.
- **FR-014** Provide progress, pause, cancel and explicit resume for bulk
  scanning and duplicate checks. Show activity and elapsed time beside
  the action. During verification show batch coverage and candidate
  progress. Label throughput-based time estimates with their scope
  and indicate when remaining time is unknown.
  Preserve completed pages and successful
  hashes for the active verification batch. Closing a browser or restarting
  must not silently replay a question or approve new work. Reject stale
  decisions, isolate scopes and guard concurrent writers. Explain when a
  fresh scan is needed. Preserve cumulative spend on rescan.
- **FR-015** Configure separate USD thresholds for AWS investigation
  requests, downloads and retrieval combined, and for model requests.
  Before dispatch reserve projected costs including retries and failures.
  Display cumulative estimates and rates. Pause before exceeding a threshold.
  Require a current authenticated one-use decision showing the operation,
  increment, projected total, applicable threshold and basis. Rejection,
  expiry or disconnection cannot permit dispatch. Keep startup probes
  separately disclosed, metered and bounded (GR-103 through GR-112).
- **FR-016** Separate per-turn execution, tool and model limits from
  cumulative chat limits and resumable job safeguards. Keep finite
  resource limits and configurable request timeouts. Stop stalled attempts
  without recording a completed page or hash. Show remaining gaps.

## Non-functional and security requirements

- **NFR-001** Make transitions deterministic for the same validated state
  and inputs. Bound startup checks and retries. Account for their costs.
  Prevent concurrent or interrupted updates from advancing progress twice.
- **SEC-001** Apply all [guardrails](../GUARDRAILS.md), especially GR-001
  through GR-020, GR-034 through GR-041 and GR-103 through GR-129.
  Keep destination checks outside agent tools. Protect checkpoints and
  audit transitions. Never expose stored state before authentication.
- **SEC-002** Enforce manifest, approval, execution and verification controls
  (GR-070 through GR-102) even for direct requests and resumed work.

## Acceptance criteria

Use synthetic fixtures and mocked services, including browser and direct
backend tests. See [local verification evidence](../DELIVERY.md#guided-workflow-verification).

- [x] **AC-001** Omit each bucket, alias the same bucket, deny either
  access, time out a check or disable audit. Each launch fails safely
  with no listener, model request, inventory or write. Valid distinct
  buckets pass with read-only credentials.
- [x] **AC-002** With assessment next, simulate missing settings, bad key,
  unavailable model, exhausted quota and a timeout. Verify safe launch
  failure. Verify successful synthetic access without a balance lookup.
  With scan or verified completion next, verify a failed readiness check
  permits deterministic work and no further automatic model calls.
- [x] **AC-003** From a fresh scope, reach scan and assessment in the
  browser without CLI commands or typed questions. Verify one listing
  for unchanged evidence, separate facts and interpretation, a targeted
  follow-up and the next outstanding task.
- [x] **AC-004** Interrupt a scan, truncate a listing and exhaust quota
  during assessment. Verify visible gaps, blocked advancement, preserved
  usage and recovery without repeating valid work or leaking secrets.
- [x] **AC-005** Restart and reset chat. Verify isolated chat and resumed
  progress. Change either bucket or prefix, mutate evidence, corrupt a
  checkpoint and submit concurrent retries. Verify isolation, invalidation
  or safe refusal and no duplicate advance.
- [x] **AC-006** Attempt to bypass prerequisites through the UI, direct
  requests and model instructions. Reject premature assessment completion,
  planning, approval and execution. Missing capabilities remain blockers.
- [x] **AC-007** Exercise simulated downstream outcomes. Only current
  successful reconciliation opens the completion summary. Reject stale
  approval, unresolved archives, failed verification and fabricated
  completion flags. Repeat end to end under SPEC-012 before claiming
  actual migration completion.

- [x] **AC-008** Simulate confirmed credit exhaustion with scan next and
  with assessment next. Verify disclosure before the synthetic request,
  no mission data transmitted and the FR-012 terminal message before any
  inventory listing or question. Check the billing link, persistent browser
  warning and disabled AI actions for scan, and nonzero exit without a
  listener for assessment. Assert that both messages explain why assessment
  blocks completion and only the first permits scanning. Repeat with only
  verification remaining and with a verified mission. Confirm neither
  requires payment to proceed or review results. Restore access and verify
  the warning clears.
- [x] **AC-009** Simulate ambiguous quota, generic HTTP 429, bad key,
  unavailable model and timeout. Verify actionable, sanitised messages
  without a false claim of zero credit. Standalone CLI scan makes no
  provider requests.

- [x] **AC-010** Scan beyond one analysis batch. Switch batches without
  relisting or carrying chat history. Resume a paginated scan after restart
  and verify saved totals, cursor privacy and scope isolation.
- [x] **AC-011** Pause during duplicate verification. Resume without
  downloading completed batch members again. Cancel pending work and
  confirm that incomplete operations do not advance the checkpoint.
  Check that progress appears beside the action, estimates identify
  the current batch and resumed totals exclude cached reads.
- [x] **AC-012** With small AWS and AI budgets, inspect costed decisions
  before dispatch, check acceptance and denial, and verify cumulative
  estimates survive a new conversation, restart and rescan.
- [x] **AC-013** Exercise request timeouts, per-turn and cumulative limits,
  disk capacity, concurrent ownership and corrupt progress. Verify safe,
  visible failure and retained checkpoints.

## Out of scope

Provisioning buckets, modifying IAM, managing provider billing, restoring
chat transcripts and implementing downstream investigation or migration
algorithms belong outside this feature.
