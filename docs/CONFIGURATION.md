# Assessment configuration

**Before using assess or web**, confirm that the selected provider account
can use the model and has available API quota. Check billing and spending
limits. A valid key does not guarantee usable quota. Web startup checks access
with one synthetic request after local and bucket checks when configured. The CLI
scan requires no provider account.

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

### Web prerequisites

Configure two different existing general-purpose S3 buckets. The app never
creates them. Keep the source role read-only. It needs scoped source access
and permission to list the destination bucket for a zero-key startup check.
See [AWS setup](AWS-SETUP.md). Destination object access is not needed for
investigation; execution uses the separately configured role below.

| Web setting | Meaning |
| --- | --- |
| `S3_DESTINATION_BUCKET` | Required destination bucket name without a prefix or URI |
| `S3_DESTINATION_REGION` | Defaults to `AWS_REGION` |
| `S3_SOURCE_OWNER` | Expected 12-digit AWS account ID, defaults to the assessor role account |
| `S3_DESTINATION_OWNER` | Expected account ID, defaults to the source owner |
| `DESTINATION_EXECUTOR_ROLE_ARN` | Optional, separate role used only after explicit manifest approval. Its temporary session is narrowed to one approved destination key at a time. |

Both checks run before the provider probe or browser server. Check region,
ownership, role assumption and listing permissions if startup fails.
Each check uses STS and an S3 LIST request. The startup checks have separate
bounded allowances and audit entries. They may incur charges.

Saved investigations are keyed by both bucket identities, source prefix,
regions and role. Earlier source-only checkpoints remain private on disk
and are not imported into a destination-bound investigation. A new scope
starts with a fresh scan and its own spending estimates. On restart, the
first operation checks saved pages against S3 before reuse. This can incur
LIST charges. If evidence changed, use **Rescan**. A single scan cannot
detect changes made after it finished. Rescan after known source changes.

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

A failed model check disables AI actions. If assessment is next at launch,
the app exits before opening a listener. Restore access and relaunch.
A scan or local duplicate checks can proceed without model access when
they are next. After fixing
billing or connectivity, select **Retry API check**. Startup and the single
optional retry can each incur API charges. Restart after changing settings
or exhausting the retry.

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

The launcher reads these optional settings from the shell or private
`.env` file. Restart after changes. The defaults are illustrative planning
inputs. Check your actual region, storage class and model rates.

| Variable | Default | Meaning |
| --- | ---: | --- |
| AWS_BUDGET_USD | 10 | Cumulative AWS estimate before approval |
| MODEL_BUDGET_USD | 5 | Cumulative model estimate before approval |
| S3_LIST_USD_PER_1000 | 0.01 | USD per 1,000 LIST attempts |
| MODEL_INPUT_USD_PER_MILLION | 5 | USD per million reserved input tokens |
| MODEL_OUTPUT_USD_PER_MILLION | 20 | USD per million reserved output tokens |
| AWS_REQUEST_LIMIT | 1000000 | Maximum STS and S3 attempts per job or conversation |
| REQUEST_TIMEOUT_SECONDS | 120 | AWS inactivity and provider request timeout |
| INVENTORY_DISK_GB | 4 | Saved inventory page allowance per scope |

Use a zero USD budget to require approval for every positive estimate.
The app reserves costs before dispatch, including retries and failed attempts.
Each approval covers one request. A higher ongoing threshold requires editing
the local configuration. Estimates persist for the bucket, prefix, region
and role within the same destination-bound investigation across rescans, conversations and restarts. The startup probe and
its optional retry are separately bounded and excluded. STS is counted with
zero estimated charge. Model input reservations use serialized request
length plus 2,048 tokens of framing allowance. Output uses the requested cap.
Reservations can significantly exceed actual usage.

| Resource | Web policy |
| --- | --- |
| Inventory | Pages of up to 1,000 objects. Analysis batches of up to 50,000 objects, 16 MiB of metadata and 100,000 path separators |
| Downloads and transfers | 1,000 GB and 1,100 GB respectively per conversation or job. Each listing reserves 4 MiB, STS 64 KiB, each download its size plus 64 KiB, each model request its input allowance plus 256 KiB initially, then additional response bytes as received |
| Agent turn | 30 minutes, 20 model calls and 40 tools |
| Conversation | 2,000 model calls, 4,000 tools, 40 million input and 2.4 million output tokens. Each response permits up to 1,536 output tokens |
| Context | 2,000 characters per question, 8 KiB browser request, 96 KiB per model request, 16 MiB per successful provider response and 24,000 characters per tool result |
| Execution | Seven days active time per job or conversation including approval waits. Resume saved work in a new job if interrupted |
| Temporary agent state | 32 MiB with headroom for one request and response |

Transfer reservations exclude wire overhead. Local limits bound workloads
without imposing OS quotas. Temporary state checks run at turn and provider
boundaries and every 100 ms while active. The runtime can write between checks.
The inventory allowance excludes audit logs, checkpoint control records,
the current hash journal and filesystem overhead. Protect the local state
directory and keep sufficient disk space. A changed source requires a rescan.

### Large model responses

The app automatically buffers each successful AI response up to 16 MiB,
including stream framing and metadata. It reserves 256 KiB of transfer
capacity initially and counts additional bytes as they arrive. This needs
no prompt or second model call. Token, spending, time, storage and total
transfer limits still apply.

Requests above 96 KiB stop before dispatch. Provider error bodies are
limited to 256 KiB. If a response exceeds its limit, the app discards it
and identifies which limit was reached. The provider may still charge
for the call.

With a valid saved scan, select **Start assessment** to retry. For chat,
start a new conversation and narrow the question. Retrying can incur charges.

### ZIP inspection

After assessment the web app offers inspection for names ending in
`.zip` or `.zip64`, ignoring case. It checks directory structure before
counting entries. Other extensions, disguised archives and non-UTF-8
entry names may need separate investigation. A missing candidate count
cannot establish archive-free coverage.

The outer ZIP can be larger than memory. The reader starts with at most
4 KiB at the end, extends up to 65,557 bytes for comments and requests
additional directory and nested entry ranges as needed. Small archives
can fit entirely in the first range. No extracted files are written.
Each range uses the listed ETag and counts towards the existing AWS
request, download, transfer and spending limits, including retries.

The following safety limits apply to each outer ZIP and its descendants.

| Resource | Limit |
| --- | --- |
| Directory metadata | 8 MiB, 10,000 entries, 4 MiB of encoded names |
| Entry name | 1,024 bytes |
| ZIP nesting below root | 4 levels |
| Selected entry | 32 MiB compressed and 32 MiB expanded |
| Cumulative selected expansion | 128 MiB |
| Expansion ratio | 200 to 1 |

The selected-entry size limits do not restrict the size of a video
listed by directory metadata alone. Stored and deflated ZIP entries
are supported. Encrypted, unsafe, unsupported or over-limit entries
leave explicit gaps. A failed directory can leave the entire ZIP
unresolved. The app saves completed reports including these gaps.
Resuming retries an interrupted root, which can repeat charges.
Rescan replaces reports and retains spending totals.

### Additional archive formats

The guided **Inspect remaining archives** step uses a local Python 3.9+
interpreter and system libarchive with RAR, RAR5, 7z, TAR and ZIP readers.
On macOS the app looks first for the Command Line Tools Python, then
/usr/bin/python3. Linux uses /usr/bin/python3 and libarchive.so.13.
The app checks this helper before requesting archive payloads.
gzip is decoded locally with zlib, including TAR.GZ and TGZ.
Other formats or unsupported codec variants stay unresolved.

Each additional root or previously listed non-ZIP member must fit within
32 MiB. Each decoded file or intermediate gzip stream has the same limit.
The reader enforces four nested levels, 10,000 entries, 2 MiB total path
text, 1,024 bytes per path, a 200-fold per-container expansion ceiling and
128 MiB cumulative expansion per invocation. gzip intermediates count too.
Unsafe, encrypted, corrupt or over-limit input leaves the entire affected
container unresolved. The reader creates no extracted files on disk.
The child has 25 CPU seconds, a 30-second deadline and a 6 MiB output cap.
Linux limits address space to 512 MiB. macOS samples resident memory every
250 ms and terminates the helper over 512 MiB. Brief spikes are possible.

### Global duplicate verification

The guided comparison covers up to 50,000 logical files, 64 MiB of
accounted ZIP reports and path metadata, and 1 TB of pending logical
candidate bytes per run. These computation limits are independent of AWS
transfer approvals. Standalone candidates stream through SHA-256.
ZIP candidates are read in ranges of up to 4 MiB and hashed while
decompressing. The 32 MiB nested container limit still applies to opening
parent archives. Candidate streams are checked against declared size,
ratio and CRC. Previously read sequential entries reuse their hashes.

The comparison handles up to 500,000 folder memberships, 16 MiB of
distinct scope paths, 25,000 overlapping pairs and 500,000 pair comparisons.
The private result must fit in one 8 MiB checkpoint. A pair limit marks
overlap incomplete. Other exhausted limits stop affected work. Unread
entries or failures prevent claims of complete coverage. Directories and
backups are compared by counts of matching content, independently of
filenames. Empty directories have no comparable files. Each extra copy
contributes its expanded size once. This estimate cannot predict the
destination bill or justify discarding any file.

### Read recovery

Guided S3 listings and downloads allow up to three dispatches per read,
including SDK retries. Web startup probes stay separate. A stalled stream
can restart from the beginning of that object or selected range. The
application backs off for 250 ms and 500 ms between its own attempts.
Every dispatch reserves usage again and can require fresh approval.
Pausing cancels retry waits. A failed listing cannot advance the scan.

After exhausted read attempts, the global comparison records the failed
candidate, continues with other files and marks coverage incomplete. The
completed count includes reused hashes. Failed and remaining counts are
separate. When remaining reaches zero, **Retry failed files** becomes
available if any candidates failed. Source changes, declined approvals,
quota limits and local checkpoint failures still stop the affected job.

**Retry failed archives** is available for additional formats after their
initial inspection. Only unresolved reports are selected. The app rereads
those containers and any required ZIP ancestors, keeps successful reports
and file hashes, and rebuilds global results on the next comparison.
Earlier generic decoder errors cannot distinguish corruption from an
unsupported feature. The updated reader checks RAR4 and RAR5 header and
payload CRCs independently. Missing CRCs, encrypted or split archives,
unsupported methods, encoding problems and integrity failures leave gaps.
Repeating a read cannot repair a damaged source.

### File classification

After global comparison the web UI offers four independent rules, all on
by default. Select **Classify files** or **Reclassify files** to save the
selected rules with a successful result. Disabling all four retains the
metadata protection check.

| Rule | Version 1 evidence |
| --- | --- |
| Finder cache | Exact basename `.DS_Store`, at least 6,148 bytes and size congruent to 4 modulo 512 |
| Windows thumbnails | Exact basename `Thumbs.db`, at least 1,536 bytes and a multiple of 512 |
| Temporary and backup | Name starting with `~$` or ending in .tmp, .temp, .bak or .swp, ignoring case |
| Empty | Zero logical size |

The cache tests are heuristics. Atypical cache sizes, temporary names and
empty files require review. The first matching rule wins. Before these
checks the classifier protects AppleDouble names, desktop.ini, .nomedia
and recognised sidecar and metadata extensions, including .xmp, .aae,
.json and .srt even before a backup suffix. Unmatched files are kept.
A leading dot alone has no significance. The broader CLI and chat
temporary-file hints cannot approve exclusions.

The classification step reads no payloads and uses no model. After a
restart the usual listing validation can incur AWS charges. The report
must fit the 8 MiB checkpoint and configured inventory disk limits.
A failed replacement leaves the prior saved report in effect.

### Download approval

The session view uses decimal GB (1 GB = 1,000,000,000 bytes). Initial
download and transfer thresholds are 1,000 GB and 1,100 GB respectively.
Downloads count towards both. Charges can accrue before any prompt.
An archive inspection or duplicate check pauses before an S3 GET that would exceed either data
threshold. Each approval covers one attempt, including its transfer reservation.
Retries are assessed again. Declining skips further over-budget reads in
this conversation or stops the current job. A disconnect or expired execution timer cancels the
pending read. Unread files remain unverified. CLI limits are unchanged.

The estimate covers the entire proposed GET, not just the excess. The
following illustrative assumptions are editable in the private `.env` file.
Check [AWS S3 pricing](https://aws.amazon.com/s3/pricing/) for your region,
storage classes and network path before approving. Restart after changes.

| Setting | Default USD | Applied to |
| --- | ---: | --- |
| S3_EGRESS_USD_PER_GB | 0.12 | Each decimal GB downloaded |
| S3_RETRIEVAL_USD_PER_GB | 0.03 | Each decimal GB outside S3 Standard |
| S3_GET_USD_PER_1000 | 0.01 | 1/1,000 of this rate per attempt |
| S3_PUT_USD_PER_1000 | 0.005 | 1/1,000 of this rate per planned destination object |
| S3_STORAGE_USD_PER_GB_MONTH | 0.023 | Each decimal GB of destination Standard storage per month |

Planning uses these same assumptions to estimate one time source reads,
retrieval, transfer and destination PUT requests, plus one month of destination
Standard storage. Source reads count each source object once when a retained
occurrence depends on it; PUTs count each retained logical occurrence. It uses
expanded destination bytes and compressed source object bytes separately. An
unresolved disposition makes the cost estimate incomplete. These assumptions
are not live regional prices or a billing guarantee. The estimate excludes
discounts, free allowances, taxes, AI usage and other services. The app does
not query your AWS billing account.
