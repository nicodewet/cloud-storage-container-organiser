# Creating the IAM Role

Follow [Configuration](CONFIGURATION.md) to prepare `.env`. Skip creation if your profile can already assume a suitable read role.

The role needs scoped list and read access to the source. Web startup also needs list permission on the configured destination. Your AWS profile switches to it temporarily each time the program runs. You create it once, in the AWS console. The role itself is free. S3 requests can incur charges.

You need the AWS CLI with a working profile, and console access that allows you to create IAM roles. These steps assume the bucket is in the same AWS account.

## 1. Find your identity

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

## 2. Print the permissions policy

In `.env`, set `S3_BUCKET`, `S3_PREFIX`, `AWS_REGION` and `AWS_PROFILE`. Then set the ARN the new role will have, using your own account number:

```text
ASSESSOR_ROLE_ARN=arn:aws:iam::123456789012:role/storage-assessor
```

Print the policy and keep the output for step 4:

```bash
npm run --silent scan -- --print-policy
```

The command prints JSON locally without contacting AWS. It grants `s3:ListBucket` on the bucket and `s3:GetObject` on matching objects. A nonempty prefix restricts listing through `s3:prefix` and narrows the object ARN. This is the source investigation policy. It does not include the web
destination check. For web use, confirm with the AWS administrator that
the role also has `s3:ListBucket` on the exact destination bucket ARN.
Startup still assumes separate list-only sessions for the source and
destination. The investigation session remains restricted to the source.
Execution needs a separate destination role; see below. The application does
not grant permissions or provision either bucket.

## Destination executor role

Do not grant destination object permissions until the SPEC-011 execution path
has been reviewed for your environment. When ready, configure a separate
`DESTINATION_EXECUTOR_ROLE_ARN`. Its trust policy should name the same local
principal allowed to assume the assessor role. Its identity policy should
allow `s3:ListBucket` on the exact destination bucket ARN and `s3:GetObject`
and `s3:PutObject` on the destination bucket's object ARN
(`arn:aws:s3:::DESTINATION_BUCKET/*`). Do not grant delete, ACL, tagging,
bucket-management or IAM permissions. The listing permission is used only for
SPEC-012's full destination inventory check.

At execution, the application assumes this role with a session policy limited
to one exact manifest key. The final S3 HTTP request check independently
restricts methods, region, bucket and key; writes use `If-None-Match: *` and
cannot replace an existing object. Verification assumes a separate list-only
session for full-bucket inventory, then exact-key read sessions to hash each
approved destination object. The existing source role remains read only. No
role or policy is created or modified by the application.

## 3. Create the role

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

## 4. Add the permissions

1. Open the new `storage-assessor` role. On the **Permissions** tab, choose **Add permissions**, then **Create inline policy**.
2. Choose **JSON**, replace the contents with the policy printed in step 2, and choose **Next**.
3. Enter the policy name `storage-assessor-read-only`, then choose **Create policy**.

## 5. Check that it works

This prints only the identity you switched to, not the temporary credentials. Use your own account number and profile:

```bash
aws sts assume-role --role-arn arn:aws:iam::123456789012:role/storage-assessor --role-session-name check --query AssumedRoleUser.Arn --output text --profile YOUR_PROFILE
```

The output should end in `assumed-role/storage-assessor/check`. You can now run `npm run scan`.

## If something goes wrong

| Problem | What to check |
| --- | --- |
| `AccessDenied` mentioning `sts:AssumeRole` | The trust policy contains the principal ARN from step 1, and `.env` has the right profile and role ARN. New roles can take a minute to become usable |
| `AccessDenied` when listing the bucket | The inline policy matches the bucket and prefix in `.env`. A bucket policy can also deny access |
| `PermanentRedirect` | `AWS_REGION` is not the bucket's region |
| The console will not let you create a role | Ask your AWS administrator, and give them the two policies |

If you later change `S3_BUCKET` or `S3_PREFIX`, print the policy again and update the inline policy. When you no longer need the program, delete the role in the IAM console.
