# Cloud Storage Container Organiser

The goal is to investigate an existing S3 bucket and create
a new, logically organised S3 repository containing everything
worth preserving, without unnecessary duplicates or redundant
system-generated files.

**The source bucket must remain unchanged.**

## What works today

The current release investigates a source bucket. It cannot yet migrate
files or verify a destination. Use the CLI for reports or the web UI for
interactive questions. Each builds its own inventory.

**AI assessment and web conversation require a working provider API key,
model access and available API quota.** A key alone does not establish
availability. ChatGPT billing is separate from OpenAI API billing.
At startup the web app sends one small test request to the selected
provider. This can incur API charges. No S3 data is sent. The check
tests current access and cannot measure your remaining balance.
Use `npm run scan` without a model. AWS charges can apply.

The [planned workflow](specs/013-mission-workflow/spec.md) will require
two distinct, pre-existing buckets before application startup and guide
you from scan and assessment through approval, migration and verification.
The current release has no destination setting.

## Getting Started

1. [Install dependencies and run the tests](docs/DEVELOPMENT.md).
2. [Configure the scope and review privacy and limits](docs/CONFIGURATION.md).
3. [Set up or check the read-only IAM role](docs/AWS-SETUP.md).

## Interactive investigation

Set the selected provider key in your shell or private `.env` file. After [configuration](docs/CONFIGURATION.md#web-session), run

```bash
npm run web
```

Check the terminal for the API result. Open the printed 127.0.0.1 address
and enter the private code. If access failed, the browser explains the
impact before you ask a question. Questions are disabled. You can still
run `npm run scan` in another terminal. Resolve the issue and select
**Retry API check** once, or restart after changing settings.

Check the displayed bucket, prefix and provider before asking a question.
Questions, relevant history, names, paths and metadata may go to that
provider. Never enter secrets. Use only `scan` for confidential names.
AWS charges can apply from the first question.

Ask “How many objects are under photos/?” using a folder relative to your
prefix. Follow up with “How large is it?” Expand the tool evidence to check
the answer and **Session usage and limits** to see cumulative reservations.
Only matching SHA-256 sets establish verified duplicates. Read warnings
before interpreting counts.

**New conversation** clears history, inventory and budgets. Connecting
from another tab also replaces the conversation. Stop with Ctrl+C before
changing scope in `.env` and restarting. External provider behaviour still
awaits [live verification](specs/DELIVERY.md).

## CLI usage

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
