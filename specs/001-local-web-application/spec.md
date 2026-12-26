# SPEC-001: Local Web Application

## Objective

Establish a locally hosted web application as the primary user
interface for Cloud Storage Container Organiser.

Deliver a minimal working vertical slice that enables the user
to interact conversationally with the existing agent.

## Functional Requirements

- FR-001: The application must provide a browser-based user
  interface.
- FR-002: The application must run locally without requiring
  additional cloud infrastructure.
- FR-003: The user must be able to submit messages to the agent
  and receive responses.
- FR-004: The conversational interface must support multi-turn
  interactions.
- FR-005: The agent must be able to use existing storage
  investigation tools when responding to user requests.
- FR-006: The interface must display meaningful investigation
  progress and errors.
- FR-007: Agent responses must be grounded in actual
  investigation results where applicable.

## Non-Functional Requirements

- NFR-001: Reuse the existing application and agent harness
  wherever practical.
- NFR-002: Prefer a simple, maintainable implementation.
- NFR-003: Avoid unnecessary frameworks and dependencies.
- NFR-004: Support responsive interaction during long-running
  investigations.

## Security Requirements

Comply with all mandatory guardrails defined in
`specs/GUARDRAILS.md`.

- SEC-001: The web application must bind to localhost by default.
- SEC-002: AWS credentials and model provider credentials must
  remain exclusively within the backend.
- SEC-003: The source storage container must remain read-only.
- SEC-004: Security controls must be enforced by the backend
  rather than relying on the user interface or LLM instructions.

## Acceptance Criteria

- [ ] The application can be started locally using documented
      instructions.
- [ ] The user can access the application through a web browser.
- [ ] The user can submit a question to the agent and receive
      a genuine LLM-generated response.
- [ ] The agent can invoke an existing storage investigation
      tool and incorporate its results into a response.
- [ ] The user can ask follow-up questions without losing
      relevant conversational context.
- [ ] Investigation progress and errors are visible to the user.
- [ ] No credentials are exposed to the browser.
- [ ] No source storage objects are modified or deleted.
- [ ] Relevant automated tests pass.
- [ ] README.md contains instructions for starting and using
      the web application.

## Out of Scope

- Comprehensive storage dashboards.
- Interactive file explorers.
- ZIP archive investigation.
- Duplicate detection enhancements.
- Unnecessary file detection.
- Migration planning.
- Migration approval and execution.
- Cloud deployment.

These capabilities will be addressed through subsequent
feature specifications.