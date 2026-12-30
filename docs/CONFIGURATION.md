# Assessment configuration

**Before using assess or web**, confirm that the selected provider account
can use the model and has available API quota. Check billing and spending
limits. A valid key does not guarantee usable quota. Web startup checks access
with one synthetic request after local configuration checks. The CLI
scan requires no provider account.

These settings cover the current source-only investigation tools.
[SPEC-013](../specs/013-mission-workflow/spec.md) defines future mandatory
source and destination checks. The current read role covers only the source.

After [installing dependencies](DEVELOPMENT.md), create the Git-ignored configuration file in the project root if it does not already exist.

```bash
cp .env.example .env
```

Edit `.env`. The CLI and web server load it with Node's `--env-file` flag. Existing shell variables take precedence. Keep AWS access keys out of this file.

| Variable | Value |
| --- | --- |
| `S3_BUCKET` | Source bucket name without `s3://` |
| `S3_PREFIX` | Empty for the whole bucket or a prefix such as `photos/2024/`. A nonempty prefix must end in `/` and exclude `*`, `?` and `$` |
| `AWS_REGION` | Bucket region |
| `AWS_PROFILE` | Existing local profile for assuming the role. The SDK resolves credentials if omitted |
| `ASSESSOR_ROLE_ARN` | Read role ARN, e.g. `arn:aws:iam::123456789012:role/storage-assessor` |
| `MODEL_API` | For assess and web, `openai` (default when unset) or `anthropic` |
| `MODEL_ID` | For assess and web, a model available to your provider account |
| `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` | For assess and web, supply the key for the selected provider |

Follow [AWS setup](AWS-SETUP.md) to create or check the role. Recheck its policy whenever the bucket or prefix changes.

## Privacy and costs

- Run `npm run scan` for metadata only. Listing incurs S3 request charges.
- Run `npm run assess` only if you can share file and folder names and other metadata with the model provider. Verification can incur additional request, retrieval and transfer charges. The application streams object contents through a local hash without saving them to disk or sending them to the model.
- Treat `state/`, `logs/` and `reports/` as sensitive. Git ignores these directories, but they can contain names and paths. Review them before sharing.

## Web provider errors

**No API credit remaining** means the provider explicitly reported exhausted
credit. **API quota exhausted** can also mean a spending limit. For OpenAI,
check the [API credit balance](https://platform.openai.com/settings/organization/billing/overview)
and [spending limits](https://platform.openai.com/settings/organization/limits)
for the organization that owns the key. ChatGPT billing is separate.
For temporary throttling, wait for the limit to reset.

A failed startup check blocks questions before any S3 listing. After fixing
billing or connectivity, select **Retry API check**. Startup and the single
optional retry can each incur API charges. Restart after changing settings
or exhausting the retry. For an error during conversation, resolve the
issue and select **New conversation**.

## Per-run limits

[Configuration code](../src/config.mjs) fixes these budgets. They have no environment overrides.

| Resource | Limit |
| --- | --- |
| Inventory | 50,000 objects including folder markers |
| S3 requests | 300 HTTP attempts including retries |
| Verification downloads | 500 MiB (524,288,000 bytes) reserved by listed size, including failed attempts |
| Tools | 40 calls, 24,000 characters per serialised result |
| Model | 20 calls, 24,000 output tokens total, 8,192 per call |
| Input tokens | Cancellation requested after reported cumulative usage exceeds 400,000 |

## Reading the results

The CLI prints the report and audit paths after writing the report. Check the measured facts even when the model supplies a summary.

- If `overview.coverage.complete` is false, the inventory was truncated. Scan smaller prefixes separately. Comparisons within one run cannot detect duplicates across separate scans.
- Only current objects are visible. Noncurrent versions and incomplete multipart uploads can make billed storage higher.
- Verification skips `GLACIER` and `DEEP_ARCHIVE`. The session policy omits `kms:Decrypt`, so objects requiring that permission, including those encrypted with customer-managed KMS keys, can remain unverified.
- An **Incomplete agent run** warning means the agent returned an unfinished status or reached a limit. The CLI exits with code 1 and retains the measured facts. Earlier errors such as failed listing can prevent report creation.

## Web session

Use the same scope, read role and model settings as for assessment. For the
web server, use an existing profile in the shared AWS credentials or config file (credentials file takes precedence) with resolved AWS keys
or leave AWS_PROFILE empty and supply AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY
and any AWS_SESSION_TOKEN in the launching shell. Prefer short-lived source
credentials. Do not put AWS keys in the project. Interactive SSO, role chains
and credential processes are unsupported here because automatic discovery
can initiate unmetered requests. The backend assumes the scoped role before
any S3 request. Use a standard commercial AWS region.

[Web limits](../src/config.mjs) apply to the whole conversation, including
failed turns. Only a human-reviewed code change should increase them.
The browser cannot override them.

| Resource | Session policy |
| --- | --- |
| Listing | 50,000 objects, 16 MiB of serialized metadata, 100,000 path separators |
| AWS | 300 combined STS and S3 attempts including retries, 500 MiB of listed download sizes charged per attempt |
| Transfer | 768 MiB of reserved application payloads. Each listing reserves 4 MiB, STS 64 KiB, each download its size plus 64 KiB, each model request its input allowance plus 256 KiB |
| Tools | 40 calls, 24,000 serialized characters per result |
| Model | 20 calls including retries and summaries. Reserve up to 1,536 output tokens per call within 24,000 total. Reserve serialized request bytes plus 2,048 for framing against 400,000 input tokens |
| Context | 2,000 characters per question, 8 KiB browser request, 96 KiB per model request and 256 KiB per streamed provider response |
| Time and state | Five minutes of active work across turns. Check temporary state against 32 MiB with headroom for a request and response |

Reservations can exceed billed usage. Reported tokens depend on provider
telemetry. Transfer accounting excludes wire overhead. Memory is bounded by
workload sizes, without an OS process quota. State checks run at turn and
provider boundaries and every 100 ms during work. The runtime can write
between checks. A terminal failure stops the session. Review the evidence
already shown before starting another conversation.
