# Cloud Storage Container Organiser

The goal is to investigate an existing S3 bucket and create a new, logically organised S3 repository containing everything worth preserving, without unnecessary duplicates or redundant system-generated files. **The source bucket must remain unchanged.**

## Current milestone

The local CLI assesses one bucket or prefix and writes a Markdown report. It makes no changes in S3. Evidence-based reorganisation planning, preservation decisions and creation of the destination repository are future work.

| Command | Model | Object downloads | Report |
| --- | --- | --- | --- |
| `npm run scan` | None | None | Measured facts and suspected duplicate counts |
| `npm run assess` | Anthropic or OpenAI | Selected duplicate checks only | Measured facts, verification results and a separate model assessment |

## Getting started

1. [Install dependencies and run the tests](docs/DEVELOPMENT.md).
2. [Configure the scope and review privacy and limits](docs/CONFIGURATION.md). Use only `scan` if names are confidential.
3. [Set up or check the read-only IAM role](docs/AWS-SETUP.md).
4. Run `npm run scan` and review the report before optionally running `npm run assess`.

See [Architecture](docs/ARCHITECTURE.md) for how the CLI measures storage, checks duplicates and enforces read-only access.

## Specifications

Product requirements and future capabilities belong in [specs/](specs/). Each feature uses `specs/NNN-feature-name/spec.md`. The technical guides describe the current implementation.
