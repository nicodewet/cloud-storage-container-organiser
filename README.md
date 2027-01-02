# Cloud Storage Container Organiser

The goal is to investigate an existing S3 bucket and create
a new, logically organised S3 repository containing everything
worth preserving, without unnecessary duplicates or redundant
system-generated files.

**The source bucket must remain unchanged.**

## What works today

The current release investigates a source bucket and can run approval-bound
standalone and archive-member migration through the web UI when a separate
destination role is configured. The web UI also verifies destination objects
and reconciles exclusions before reporting completion. Use the CLI for reports or the web UI for resumable scans,
recursive archive inspection, global duplicate checks, file classification and
interactive questions. The CLI and
web application keep separate inventories.

**AI assessment and web conversation require a working provider API key,
model access and available API quota.** A key alone does not establish
availability. ChatGPT billing is separate from OpenAI API billing.
When model settings are present the web app sends one small test request to the selected
provider. This can incur API charges. No S3 data is sent. The check
tests current access and cannot measure your remaining balance.
Use `npm run scan` without a model. AWS charges can apply.

**Web startup requires two existing buckets.** Set `S3_BUCKET` and
`S3_DESTINATION_BUCKET` in the private `.env` file and review the
[read-only prerequisites](docs/CONFIGURATION.md#web-prerequisites).
The app checks both buckets before testing model access. It never creates
buckets or changes permissions. Standalone CLI reports only need the source.

## Getting Started

1. [Install dependencies and run the tests](docs/DEVELOPMENT.md).
2. [Configure the scope and review privacy and limits](docs/CONFIGURATION.md).
3. [Set up or check the read-only IAM role](docs/AWS-SETUP.md).

## Interactive investigation

After [configuration](docs/CONFIGURATION.md#web-session), run

```bash
npm run web
```

Check the terminal for the API result. Open the printed 127.0.0.1 address
and enter the private code. If AI access fails with a scan pending,
you can still scan. If assessment is the next required step at startup,
fix model access and relaunch. Progress is retained.

Check the bucket, prefix, provider and [cost assumptions](docs/CONFIGURATION.md#web-session).
The initial spending thresholds are **US$10 for AWS and US$5 for AI**.
Change them in your private `.env` before starting. The estimates use
illustrative rates and cannot guarantee your bill.

1. Select **Start scan**. The app lists source metadata without AI.
   **Measured evidence** shows counts and stored GB across all saved pages.
   File types are inferred from names. A ZIP counts as one object regardless
   of how many files it contains. Existing scans get this breakdown on
   restart without downloading any files.
2. Select **Start assessment**. The model reviews inventory measurements
   and investigates the first batch. The baseline assessment cannot
   download object contents. Review measured evidence separately from
   AI interpretation.
3. If the scan found ZIP candidates, select **Inspect ZIP contents**.
   Existing assessed scans can go straight to this step after restart.
   Read **Inside ZIP archives** for image, video and other file counts,
   declared sizes and coverage gaps. The app reads ZIP directories and
   selectively opens nested ZIPs. AWS retrieval, transfer and request
   charges can apply. No AI call is needed for inspection.
   [Inspection limits](docs/CONFIGURATION.md#zip-inspection) apply.
4. Select **Inspect remaining archives** when offered. This checks
   additional containers, including RAR files previously listed inside
   ZIPs. It reuses saved ZIP directories. The local reader needs
   [Python and libarchive](docs/CONFIGURATION.md#additional-archive-formats).
   Supported sequential archives are downloaded and hashed locally.
5. Select **Find duplicates across all files**. The app compares files
   of equal size across all saved pages and supported archives. AWS
   reads may incur charges. Review **Global duplicate results** for
   matching sets, examples, differences, unresolved checks and potential
   savings in uncompressed file size. Actual S3 storage can differ.
   No file is removed or selected for deletion.
6. Select **Classify files** to check all known files using saved names,
   sizes and archive paths. Open **Classification rules** to adjust the
   checks. Use **Review uncertain files** for ambiguous findings and
   **Show evidence** to inspect likely system files or protected metadata.
   These are suggestions only. Sizes can overlap with duplicate savings.
   Unreadable archives stay unresolved. You can leave them open without
   choosing **Retry failed archives**. Planning is still blocked.

If ZIP inspection was already completed, restart the web app and follow
the next action. There is no need to repeat the scan for unchanged sources.
The initial AI assessment predates archive inspection. Later questions can
use aggregate findings. Archive inspection, comparison and classification
require no model.

Follow progress below the action buttons. The comparison estimates time
from observed throughput. File sizes, skipped reads, approvals and network
speed can change the estimate. Pause jobs before closing the browser.
Completed pages, archive reports and successful hashes survive restart.
An interrupted file may incur another charge on resume.

The comparison shows completed, remaining and failed candidate counts beside
the action. Transient S3 reads retry automatically. If a file still fails,
other candidates continue and the results show the gap. Choose **Retry
failed files** to revisit unfinished comparisons. **Retry failed archives**
rechecks unresolved additional containers such as RAR files. After that,
run the comparison again to include recovered entries. Valid hashes are
reused. [Retry costs and limits](docs/CONFIGURATION.md#read-recovery) apply.

Use **Rescan** after source changes. Switching chat batches resets chat.

Starting a job clears the chat. Inventory metadata and progress are sensitive
and persist locally under `state/investigations/`.

Questions, relevant history, names, paths and metadata may go to that
provider. Never enter secrets. Use only `scan` for confidential names.
AWS charges can apply from the first scan.

Ask “How many objects are under photos/?” using a folder relative to your
prefix. Follow up with “How large is it?” Expand the tool evidence to check
the answer and **Session usage and limits** to see usage in decimal GB
and remaining constraints. Web sessions allow 1,000 GB of S3 downloads
within 1,100 GB of total transfer. Charges can accrue before a prompt.
When archive inspection or duplicate verification would exceed a
download or transfer threshold, review the estimated cost and choose
**Allow one read** or **Decline**. Check the [pricing assumptions](docs/CONFIGURATION.md#download-approval)
before relying on the estimate.

The app handles [large AI responses](docs/CONFIGURATION.md#large-model-responses)
automatically within the existing spending and transfer budgets.

Only matching SHA-256 sets establish verified duplicates. Read warnings
before interpreting counts.

**New conversation** clears chat and its session counters. It keeps saved
inventory, ZIP reports, batch verification checkpoints and cumulative spending estimates. Connecting
from another tab also replaces the conversation. Stop with Ctrl+C before
changing scope in `.env` and restarting. The [live OpenAI check](specs/DELIVERY.md#live-openai-verification-on-2026-12-30)
verified a tool-based question and follow-up using synthetic storage.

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
