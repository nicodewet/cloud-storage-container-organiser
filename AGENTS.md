# Agent Instructions

## Specification-Driven Development

This project follows specification-driven development.

Version-controlled specifications are the authoritative
source of product requirements, feature requirements and
mandatory security guardrails.

Coding agent conversations are not authoritative sources
of requirements.

## Required Context

Before implementing a feature, read:

- `README.md`
- `specs/PRODUCT.md`
- `specs/GUARDRAILS.md`
- `specs/DELIVERY.md`
- The applicable feature specification.
- Relevant technical documentation and existing source code.

Do not load unrelated feature specifications unless required
to understand dependencies or existing behaviour.

## Feature Specifications

Individual feature specifications follow the convention:

`specs/NNN-feature-name/spec.md`

Each feature specification should define:

- Objective.
- Dependencies, where applicable.
- Functional requirements.
- Non-functional requirements.
- Applicable security requirements.
- Testable acceptance criteria.
- Out-of-scope capabilities.

Requirements must have stable identifiers.

## Development Process

When implementing a feature:

1. Read the applicable specification.
2. Inspect the existing implementation and tests.
3. Identify dependencies and applicable guardrails.
4. Identify ambiguities or conflicting requirements.
5. Establish a concise implementation plan.
6. Implement the smallest useful increment.
7. Implement and run relevant automated tests.
8. Verify compliance with the acceptance criteria.
9. Update affected documentation.
10. Update `specs/DELIVERY.md`.
11. Report outstanding requirements and known limitations.

Do not implement unrelated features or introduce speculative
capabilities.

## Specification Integrity

- Do not silently change approved requirements.
- Do not remove or weaken mandatory security guardrails.
- Obtain human approval for material specification changes.
- Raise ambiguities and conflicting requirements.
- Distinguish specified, implemented and verified behaviour.
- Do not mark acceptance criteria as satisfied without evidence.
- Do not change tests merely to conceal implementation defects.

## Engineering Principles

- Prefer simplicity and maintainability.
- Reuse existing components wherever practical.
- Deliver working software incrementally.
- Avoid premature abstractions.
- Avoid unnecessary dependencies and infrastructure.
- Prefer deterministic software for operations that do not
  require LLM reasoning.
- Enforce security guardrails through technical controls,
  not solely through prompts or model instructions.
- Verify critical behaviour through automated tests.

## Agent Harness Engineering

Use the OpenWorker Harness Builder skill when developing
or modifying the agent harness.

Follow the applicable skill guidance for tool design,
agent execution, context management, human approval,
observability and security.

Distinguish between the coding agent developing the
application and the runtime agent operating within it.

## Security and Operational Safety

All development must comply with `specs/GUARDRAILS.md`.

- Never modify or delete source storage objects.
- Do not execute real migrations during development or testing.
- Do not provision cloud resources or modify IAM policies
  without explicit human authorisation.
- Use synthetic fixtures and mocked external services for
  automated tests wherever practical.
- Do not commit credentials, personal storage inventories,
  assessment reports, migration manifests or runtime state.

## Documentation Maintenance

Documentation maintenance is part of implementation.

- `README.md` describes the project and how to use it.
- `docs/` describes the current technical implementation.
- `specs/PRODUCT.md` defines the product objectives.
- `specs/GUARDRAILS.md` defines mandatory security constraints.
- `specs/DELIVERY.md` tracks implementation progress.
- Feature specifications define required behaviour.

Avoid duplicating information across documents.

Update all affected documentation when implementation
changes make existing documentation inaccurate.

Record significant architectural decisions and their rationale.

## Git Practices

- Preserve existing uncommitted user changes.
- Keep changes focused on the applicable feature.
- Avoid unrelated refactoring.
- Do not commit or push changes without human authorisation.

## Definition of Done

A feature is complete only when:

- Applicable requirements are implemented.
- Acceptance criteria are verified.
- Relevant automated tests pass.
- Mandatory security guardrails remain enforced.
- Affected documentation is updated.
- Delivery status is updated.
- Outstanding limitations are explicitly recorded.

Do not report a feature as complete if any mandatory
acceptance criterion remains unsatisfied.