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
- **FR-005** Before launch, determine which services the next action needs.
  For an action requiring the model, including the initial AI assessment,
  require a configured provider, model, valid credentials and usable quota.
  Detect availability through a bounded synthetic request after disclosing
  possible charges and provider use in the launcher. Send no mission data.
  If the check cannot succeed, apply FR-002. A positive prepaid balance
  is neither required nor sufficient proof of access. Skip the model check
  for deterministic work, human review and completed missions.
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
backend tests. These criteria await implementation and verification.

- [ ] **AC-001** Omit each bucket, alias the same bucket, deny either
  access, time out a check or disable audit. Each launch fails safely
  with no listener, model request, inventory or write. Valid distinct
  buckets pass with read-only credentials.
- [ ] **AC-002** With assessment next, simulate missing settings, bad key,
  unavailable model, exhausted quota and a timeout. Verify safe launch
  failure. Verify successful synthetic access without a balance lookup.
  With scan or verified completion next, observe zero model calls.
- [ ] **AC-003** From a fresh scope, reach scan and assessment in the
  browser without CLI commands or typed questions. Verify one listing
  for unchanged evidence, separate facts and interpretation, a targeted
  follow-up and the next outstanding task.
- [ ] **AC-004** Interrupt a scan, truncate a listing and exhaust quota
  during assessment. Verify visible gaps, blocked advancement, preserved
  usage and recovery without repeating valid work or leaking secrets.
- [ ] **AC-005** Restart and reset chat. Verify isolated chat and resumed
  progress. Change either bucket or prefix, mutate evidence, corrupt a
  checkpoint and submit concurrent retries. Verify isolation, invalidation
  or safe refusal and no duplicate advance.
- [ ] **AC-006** Attempt to bypass prerequisites through the UI, direct
  requests and model instructions. Reject premature assessment completion,
  planning, approval and execution. Missing capabilities remain blockers.
- [ ] **AC-007** Exercise simulated downstream outcomes. Only current
  successful reconciliation opens the completion summary. Reject stale
  approval, unresolved archives, failed verification and fabricated
  completion flags. Repeat end to end under SPEC-012 before claiming
  actual migration completion.

## Out of scope

Provisioning buckets, modifying IAM, managing provider billing, restoring
chat transcripts and implementing downstream investigation or migration
algorithms belong outside this feature.
