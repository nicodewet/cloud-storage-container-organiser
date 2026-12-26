# Cloud Storage Container Organiser

The goal is to investigate an existing S3 bucket and create
a new, logically organised S3 repository containing everything
worth preserving, without unnecessary duplicates or redundant
system-generated files.

**The source bucket must remain unchanged.**

## Getting Started

1. [Install dependencies and run the tests](docs/DEVELOPMENT.md).
2. [Configure the scope and review privacy and limits](docs/CONFIGURATION.md).
3. [Set up or check the read-only IAM role](docs/AWS-SETUP.md).

## Usage

| Command | Model | Object downloads | Report |
| --- | --- | --- | --- |
| `npm run scan` | None | None | Measured facts and suspected duplicate counts |
| `npm run assess` | Anthropic or OpenAI | Selected duplicate checks only | Measured facts, verification results and a separate model assessment |

Run `npm run scan` and review the report before optionally
running `npm run assess`.

Use only `scan` if file and folder names are confidential.

See [Architecture](docs/ARCHITECTURE.md) for details of
the current implementation.

## Specification-Driven Development

This project follows specification-driven development.

Product requirements, feature specifications and mandatory
security guardrails are maintained in version control.

- [Product Specification](specs/PRODUCT.md)
- [Security Guardrails](specs/GUARDRAILS.md)
- [Delivery Status](specs/DELIVERY.md)
- [Coding Agent Instructions](AGENTS.md)

Individual feature specifications follow the convention:

`specs/NNN-feature-name/spec.md`

Specifications describe required behaviour. Technical
documentation describes the current implementation.
