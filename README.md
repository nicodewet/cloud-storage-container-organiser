# Cloud Storage Container Organiser

An agentic application for investigating, analysing and organising a cloud storage container and its contents, including files and folders. The application aims to understand existing storage structures, identify duplication and organisational problems, and develop evidence-based reorganisation plans.

## What the Program Does

The program examines one existing S3 bucket, or one folder within it, and writes a Markdown report describing its current state. It runs on your computer and never changes anything in S3.

```text
S3 → list metadata → local inventory → 6 bounded tools → agent → report
         (code)            (code)           (code)       (model)
```

1. **Lists the bucket.** It collects each object's name, size, modified date, storage class and ETag (an S3 fingerprint). It doesn't open any files at this stage.
2. **Analyses the list in memory.** Ordinary code calculates:
   - storage use by top-level folder, file type, storage class and age, plus the largest files;
   - organisational problems, such as empty or temporary files, names like `report (1)` or `_final`, very deep or overcrowded folders, and near-identical folder names;
   - suspected duplicate files and folders.
3. **Lets an agent investigate** (`npm run assess` only). A model explores the results through six read-only tools, choosing which folders and duplicates to look into.
4. **Verifies selected duplicates.** When the agent asks, the program downloads the suspected files and compares their SHA-256 hashes locally. Files are not saved to disk, and their contents are never sent to the model.
5. **Writes the report** to `reports/`. The model's assessment and the facts measured by code are in separate sections, so you can check one against the other.

Duplicates are **suspected** when their size and ETag match, or their size and filename match. They are **verified** only when their SHA-256 hashes match. Duplicate folders can only be suspected.

| Command | Uses a model | Downloads file contents | Result |
| --- | --- | --- | --- |
| `npm run scan` | No | No | Measured facts, with suspected duplicates counted |
| `npm run assess` | Yes | Only to verify duplicates | Measured facts, verified duplicates and the agent's assessment |

## Before You Run It

- **File and folder names are sent to the model provider** by `npm run assess`; file contents never are. If the names are confidential, use only `npm run scan`.
- **Verification can incur small AWS charges.** It downloads up to 500 MB per run. Listing the bucket also makes S3 requests, which AWS charges for.
- **Large buckets are cut off at 50,000 objects**, and the report says so. Set `S3_PREFIX` to assess one area at a time.
- **Some storage is not counted.** Noncurrent object versions and incomplete multipart uploads are not visible, so your bill may show more storage than the report.
- **Some duplicates cannot be verified.** This applies to archived objects, and to objects encrypted with a customer-managed KMS key, because the program does not request `kms:Decrypt`.
- **Local output contains file and folder names.** `state/`, `logs/` and `reports/` are ignored by Git, but take care when sharing them.
- **Node.js 22 will be needed for future AWS SDK updates**, starting with versions released after early January 2027. Node.js 20 works with the installed version.

These limits, and others, are set in `src/config.mjs`.

## Running the Assessment

1. Install the dependencies and run the tests. The tests use neither AWS nor a real model.

   ```bash
   npm install
   npm test
   ```

2. Create your configuration file. It is ignored by Git.

   ```bash
   cp .env.example .env
   ```

3. Fill in `.env`:

   | Setting | Value |
   | --- | --- |
   | `S3_BUCKET` | Name of the bucket to assess |
   | `S3_PREFIX` | Folder to assess, ending in `/`; leave empty for the whole bucket |
   | `AWS_REGION` | The bucket's region |
   | `AWS_PROFILE` | An AWS profile already configured on your computer |
   | `ASSESSOR_ROLE_ARN` | ARN of the IAM role the program will assume |
   | `MODEL_API`, `MODEL_ID` | `anthropic` or `openai`, and a model your account can use |
   | `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` | Needed only for `npm run assess` |

   Do not put AWS access keys in this file.

4. Set up the role by following [Creating the IAM Role](#creating-the-iam-role). Skip this if you already have a role that your profile can assume and that can read the bucket.

5. Run a scan without a model, and check that the facts look right:

   ```bash
   npm run scan
   ```

6. Run the full assessment:

   ```bash
   npm run assess
   ```

The program prints the locations of the report and the audit log when it finishes. If the agent stops early, for example because it reached a limit, the report is marked as incomplete.

## Creating the IAM Role

The role is a restricted identity that can only list and read the bucket you are assessing. Your AWS profile switches to it temporarily each time the program runs. You create it once, in the AWS console. IAM roles are free, and this creates no infrastructure.

You need the AWS CLI with a working profile, and console access that allows you to create IAM roles. These steps assume the bucket is in the same AWS account.

### 1. Find your identity

List your profiles, then replace `YOUR_PROFILE` with the one you want to use:

```bash
aws configure list-profiles
aws sts get-caller-identity --profile YOUR_PROFILE
```

If the second command says your session has expired, run `aws sso login --profile YOUR_PROFILE` and try again. Note the 12-digit `Account`, then use `Arn` to work out your **principal ARN**:

| Your `Arn` looks like | Your principal ARN |
| --- | --- |
| `arn:aws:iam::123456789012:user/alice` | The same value |
| `arn:aws:sts::123456789012:assumed-role/ROLE_NAME/session` | The output of the command below |
| `arn:aws:iam::123456789012:root` | None: the root user cannot assume roles. Configure a profile for an IAM Identity Center or IAM user first |

For an `assumed-role` identity, which includes IAM Identity Center (SSO) sign-ins, copy `ROLE_NAME` from between the slashes and run:

```bash
aws iam get-role --role-name ROLE_NAME --query Role.Arn --output text --profile YOUR_PROFILE
```

### 2. Print the permissions policy

In `.env`, set `S3_BUCKET`, `S3_PREFIX`, `AWS_REGION` and `AWS_PROFILE`. Then set the ARN the new role will have, using your own account number:

```text
ASSESSOR_ROLE_ARN=arn:aws:iam::123456789012:role/storage-assessor
```

Print the policy and keep the output for step 4:

```bash
npm run --silent scan -- --print-policy
```

### 3. Create the role

1. Sign in to the [IAM console](https://console.aws.amazon.com/iam/) using the same account, and choose **Roles**, then **Create role**.
2. Choose **Custom trust policy** and replace the contents with the following, using your principal ARN from step 1. This controls who can use the role.

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Principal": { "AWS": "YOUR_PRINCIPAL_ARN" },
         "Action": "sts:AssumeRole"
       }
     ]
   }
   ```

3. Choose **Next**. Do not select any permissions policies. Choose **Next** again.
4. Enter the role name `storage-assessor`, then choose **Create role**.

### 4. Add the permissions

1. Open the new `storage-assessor` role. On the **Permissions** tab, choose **Add permissions**, then **Create inline policy**.
2. Choose **JSON**, replace the contents with the policy printed in step 2, and choose **Next**.
3. Enter the policy name `storage-assessor-read-only`, then choose **Create policy**.

### 5. Check that it works

This prints only the identity you switched to, not the temporary credentials. Use your own account number and profile:

```bash
aws sts assume-role --role-arn arn:aws:iam::123456789012:role/storage-assessor --role-session-name check --query AssumedRoleUser.Arn --output text --profile YOUR_PROFILE
```

The output should end in `assumed-role/storage-assessor/check`. You can now run `npm run scan`.

### If something goes wrong

| Problem | What to check |
| --- | --- |
| `AccessDenied` mentioning `sts:AssumeRole` | The trust policy contains the principal ARN from step 1, and `.env` has the right profile and role ARN. New roles can take a minute to become usable |
| `AccessDenied` when listing the bucket | The inline policy matches the bucket and prefix in `.env`. A bucket policy can also deny access |
| `PermanentRedirect` | `AWS_REGION` is not the bucket's region |
| The console will not let you create a role | Ask your AWS administrator, and give them the two policies |

If you later change `S3_BUCKET` or `S3_PREFIX`, print the policy again and update the inline policy. When you no longer need the program, delete the role in the IAM console.

## How the Guardrails Are Enforced

| Guardrail | Enforcement |
| --- | --- |
| Read-only, scoped AWS access | `src/s3.mjs` assumes the role with a session policy allowing only `s3:ListBucket` and `s3:GetObject` in scope |
| No other AWS operations | A transport guard in `src/s3.mjs` rejects any S3 HTTP request except those two |
| No shell or arbitrary AWS access for the agent | Six registered tools in `src/tools.mjs`; built-in tools are disabled |
| No contents or credentials sent to the model | Objects are hashed locally, and tools return only metadata and verdicts |
| Untrusted names | Escaped, truncated and returned only as tool data; no tool accepts an S3 key for downloading |
| Bounded consumption | `LIMITS` in `src/config.mjs` |
| Auditing | `logs/audit-*.jsonl`, written before each action |

## Development Setup

### Prerequisites

- Node.js 20.6 or later, and npm
- Claude Code

### OpenWorker Harness Builder

This project uses the OpenWorker Harness Builder skill to assist with the development of the agentic application.

Install the skill from the project root:

```bash
npx @openworkerai/openworker-harness-builder --agent claude --project .
```

The skill is installed in:

```text
.claude/skills/openworker-harness-builder/
```

To update the skill:

```bash
npx @openworkerai/openworker-harness-builder@latest --agent claude --project .
```

Start a new Claude Code session after installing or updating the skill:

```bash
claude
```

## Initial Scope

The initial implementation will support Amazon S3 and focus on:

- Storage container discovery and investigation.
- File and folder structure analysis.
- Duplicate file and folder detection.
- Identification of organisational problems.
- Evidence-based reorganisation planning.

The initial implementation must be strictly read-only. No cloud storage resources or their contents may be modified.

## References

- [OpenWorker](https://github.com/andrewyng/openworker)
- [Agent Harness Engineering - DeepLearning.AI](https://www.deeplearning.ai/courses/agent-harness-engineering)