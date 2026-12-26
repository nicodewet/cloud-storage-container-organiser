# Assessment configuration

After [installing dependencies](DEVELOPMENT.md), create the Git-ignored configuration file in the project root if it does not already exist.

```bash
cp .env.example .env
```

Edit `.env`. The CLI loads it with Node's `--env-file` flag. Existing shell variables take precedence. Keep AWS access keys out of this file.

| Variable | Value |
| --- | --- |
| `S3_BUCKET` | Source bucket name without `s3://` |
| `S3_PREFIX` | Empty for the whole bucket or a prefix such as `photos/2024/`. A nonempty prefix must end in `/` and exclude `*`, `?` and `$` |
| `AWS_REGION` | Bucket region |
| `AWS_PROFILE` | Existing local profile for assuming the role. The SDK resolves credentials if omitted |
| `ASSESSOR_ROLE_ARN` | Read role ARN, e.g. `arn:aws:iam::123456789012:role/storage-assessor` |
| `MODEL_API` | For assessment only, `anthropic` (default) or `openai` |
| `MODEL_ID` | For assessment only, a model available to your provider account |
| `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` | For assessment only, supply the key for the selected provider |

Follow [AWS setup](AWS-SETUP.md) to create or check the role. Recheck its policy whenever the bucket or prefix changes.

## Privacy and costs

- Run `npm run scan` for metadata only. Listing incurs S3 request charges.
- Run `npm run assess` only if you can share file and folder names and other metadata with the model provider. Verification can incur additional request, retrieval and transfer charges. The application streams object contents through a local hash without saving them to disk or sending them to the model.
- Treat `state/`, `logs/` and `reports/` as sensitive. Git ignores these directories, but they can contain names and paths. Review them before sharing.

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
