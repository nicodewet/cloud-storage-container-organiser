# SPEC-001: Local Web Application

## Objective and dependencies

Provide a local browser interface for a user to ask the existing agent about
one configured S3 scope, inspect evidence and ask follow-up questions.
This is the first interactive slice of the [product](../PRODUCT.md).

Build on the [CLI assessor](../../docs/ARCHITECTURE.md), including scoped
read access, in-memory inventory, deterministic analysis, six investigation
tools, OpenWorker harness, usage controls and audit logging. No later roadmap
feature is a prerequisite.

[SPEC-013](../013-mission-workflow/spec.md) extends this initial interface.
Its durable mission records are separate from the session context in FR-004.

## Functional requirements

- **FR-001** Provide a browser conversation showing the current investigation
  scope, user messages and agent replies.
- **FR-002** Run locally without additional cloud infrastructure.
- **FR-003** Accept user questions and return responses from the configured
  model through the existing agent.
- **FR-004** Retain relevant conversation, investigation results and limitations
  across turns in one session. Bind the session to one bucket and prefix.
  Starting a new conversation, changing scope or restarting the application
  must leave the new conversation free of prior chat context. Separately
  validated inventory and cost records follow SPEC-013 FR-011 and FR-013
  through FR-016.
- **FR-005** Let the agent select existing tools to investigate a question,
  reuse applicable evidence and request additional evidence on follow-up.
  Avoid redundant listings and downloads when existing evidence suffices.
- **FR-006** Show progress during listing and tool activity. Explain failures,
  truncated coverage and exhausted limits, including what remains unknown.
  Preserve valid partial findings without presenting them as complete.
- **FR-007** Ground storage claims in investigation results. Distinguish
  measured facts, verified findings, inferences and unresolved uncertainties
  when present. Identify the evidence behind claims. Only deterministic
  verification can establish duplicate content. Keep suspected matches,
  failed checks and organisational flags distinct from verified findings.
- **FR-008** Before external model use, identify the provider and explain
  what may be sent, including user messages, relevant context, names,
  paths and other investigation metadata.

- **FR-009** Show session usage and thresholds with readable labels,
  decimal GB for data sizes and seconds for execution time. Distinguish
  reservations from billed usage. Start each web conversation with
  1,000 GB of download allowance and 1,100 GB of total transfer allowance,
  including downloads.
- **FR-010** Before a duplicate verification read would exceed the session
  download or transfer allowance, pause for explicit human approval. Show
  the full attempted read size, projected usage, threshold changes, region,
  estimated incremental USD cost and assumptions covering internet transfer,
  retrieval and GET requests. Explain exclusions and the effect of declining.
  Authorise only the displayed attempt. Never accept client-supplied limits.
  Apply SEC-007 to the decision and preserve other safety limits.

## Non-functional requirements

- **NFR-001** Reuse the existing investigation components wherever practical.
  Keep deterministic calculations and verification in application code.
- **NFR-002** Keep the implementation simple and maintainable. Document how
  to start and use the application in the [README](../../README.md).
- **NFR-003** Avoid unnecessary dependencies and infrastructure.
- **NFR-004** Keep the conversation readable and responsive while work is
  pending. Progress must be visible before the final response.
- **NFR-005** Enforce cumulative session budgets for AWS requests including
  retries, network transfers, tool and model calls, tokens and agent execution
  time. Count work from failed turns. Bound memory, context, tool results and
  temporary storage. Apply the documented [web limits](../../docs/CONFIGURATION.md#web-session).
  Buffer model responses automatically within the approved per-response
  ceiling, counting stream framing and metadata against transfer usage.
  Reject oversized responses without forwarding partial content.
  Document limits and make usage observable. A new turn must neither reset
  counters nor raise limits. Only explicit approval under FR-010 or SPEC-013 FR-015 permits
  a bounded increase. Otherwise stop affected work safely on exhaustion.

## Security requirements

All applicable [mandatory guardrails](../GUARDRAILS.md) apply. Fail safely
if a required control cannot be established.

- **SEC-001** Bind to loopback by default. Reject unauthorised browser and
  local clients, cross-site request forgery and DNS rebinding attempts
  (GR-113, GR-116–GR-117).
- **SEC-002** Keep credentials in the backend. Only authorised authentication
  to the intended provider may transmit its model credentials. Exclude secrets
  from prompts, context, tool responses, browser output, errors, reports and
  logs. Minimise metadata and keep raw object contents local
  (GR-020, GR-034–GR-038, GR-114).
- **SEC-003** Maintain read-only source protection through scoped temporary
  credentials and application controls. Expose no write or provisioning
  capability (GR-001–GR-006, GR-014–GR-019).
- **SEC-004** Validate user and tool inputs in the backend. Restrict the agent
  to permitted investigation tools. Direct requests and model instructions
  cannot bypass controls or establish content equivalence
  (GR-021–GR-027, GR-054–GR-058, GR-115, GR-119–GR-120).
- **SEC-005** Treat storage data and model output as untrusted. Bound and
  structure tool results, preserve their data role and render all untrusted
  text safely. Never execute discovered files (GR-028–GR-033, GR-118).
- **SEC-006** Protect session data and audit records against unauthorised
  access or modification. Keep sensitive artefacts out of version control
  and remove temporary personal data when no longer needed (GR-039–GR-041,
  GR-127–GR-128).
- **SEC-007** Enforce NFR-005 in the backend. Require explicit human
  authorisation for increases beyond approved thresholds. Record tool calls,
  outcomes, security violations and limit events without unnecessary personal
  data or reliance on private model reasoning (GR-103–GR-105, GR-107,
  GR-109–GR-112, GR-121–GR-122, GR-126–GR-129).

## Acceptance criteria

### Automated verification

Use synthetic inventories, mocked AWS services and a local scripted provider.
Run the existing regression suite and the following positive and negative
checks without external services (GR-130–GR-131, GR-134–GR-136).

- [x] **AC-001** Start locally using the documented command. A browser opens
  the conversation and shows the fixture scope. The default listener accepts
  only loopback connections.
- [x] **AC-002** Submit a question. The scripted provider receives it through
  the harness and its reply appears in the conversation.
- [x] **AC-003** Request a folder count from a fixture with a known answer.
  Observe the existing tool call, its result in the model request and the
  matching figure and evidence in the displayed answer.
- [x] **AC-004** Ask about a folder, then refer to it indirectly. The second
  turn retains the folder and previous findings, obtains a new detail through
  a tool and does not repeat the inventory listing.
- [x] **AC-005** Seed a unique context marker. In separate cases start a new
  conversation, change scope or restart. The marker appears in neither the
  new view nor its model requests.
- [x] **AC-006** Delay listing and a tool response. Observe progress during
  each delay and confirm that earlier messages remain accessible.
- [x] **AC-007** Simulate truncated listing, denied object reads and provider
  failure separately. Each case shows the affected scope or operation and
  the limitation without claiming complete results.
- [x] **AC-008** Exercise a known count, a hash match, a suspected folder
  match and an unreadable candidate. Check that the displayed evidence
  distinguishes measurement, verification, inference and uncertainty.
- [x] **AC-009** Check that disclosure precedes the first provider request.
  Inspect captured requests with synthetic secrets and file contents.
  Only the intended authentication mechanism receives the provider key.
  No secret or raw content enters model context or tool results.
- [x] **AC-010** Trigger an error containing a credential marker. Inspect
  browser traffic, rendered output, logs and any reports for absence of
  the marker and backend credentials.
- [x] **AC-011** Attempt writes, out-of-scope reads and unregistered tools
  through the investigation path. Verify rejection before dispatch.
- [x] **AC-012** Send unauthorised local requests, forged cross-site requests,
  unexpected host values and invalid user or tool inputs directly. Each
  case is rejected without exposing data or starting investigation work.
- [x] **AC-013** Supply hostile filenames and model replies containing active
  markup and instructions. No script runs, external resource loads or
  additional permissions result.
- [x] **AC-014** Use small budgets across multiple turns including a failed
  turn and retries. For each cumulative limit, verify retained usage, an
  observable incomplete state and no further affected work after exhaustion.
  Direct requests cannot raise the approved thresholds.
- [x] **AC-015** Exercise oversized context, tool output, memory and temporary
  storage workloads. Verify bounded handling and visible loss of coverage
  whenever evidence must be omitted. Verify that larger responses within
  budget need no prompt or replay and that exceeding either the response
  ceiling or cumulative transfer budget stops the turn safely.
- [x] **AC-016** Inspect protected audit records for tool outcomes, denied
  requests and exhausted limits. Verify that an unauthorised client cannot
  read session data or alter audit records.
- [x] **AC-017** Finish an investigation using synthetic personal data.
  Verify that temporary copies no longer needed are removed.

- [x] **AC-021** Verify labelled GB usage, cost calculations and a paused
  read before dispatch for either threshold. Exercise approval, refusal,
  replay, forged amounts, stale sessions and disconnect. Confirm failed
  attempts count, subsequent excess attempts need fresh approval and
  decisions are audited without object names or credentials.

### Documentation and regression evidence

- [x] **AC-018** Follow the README from a configured checkout to start the
  application, open the browser and ask a question and follow-up.
- [x] **AC-019** Record a passing run of the existing regression suite and
  the automated checks above.

### Live model integration verification

- [x] **AC-020** In a separate authorised check, use a configured external
  provider with synthetic storage data. Ask a question requiring a tool
  and a contextual follow-up. Confirm genuine model replies against the
  tool evidence and record a redacted result. No live AWS access is needed.
  A scripted response cannot satisfy this criterion. If the check is not
  run, record it as unverified and leave the feature incomplete.

## Out of scope

General dashboards, file explorers, archive investigation, enhanced duplicate
detection, new unnecessary-file classification, preservation decisions,
planning, manifest approval and migration are deferred. Existing problem indicators
remain available as evidence. Cloud deployment is outside initial product
scope.
