# Development

## Install and test

Use Node.js 20.6 or later and npm. Node 20 works with the pinned AWS SDK. Its compatibility warning says SDK versions published after the first week of January 2027 will require Node 22 or later.

For additional archive inspection and its tests, install the
[local archive reader prerequisites](CONFIGURATION.md#additional-archive-formats).
The reader has no pip dependencies. Run the focused synthetic tests with
`node --test test/formats.test.mjs`.

From the project root, run

```bash
npm install
npm test
```

The tests in `test/guardrails.test.mjs` use the real SDK and harness with test doubles and local servers. They need permission to listen on `127.0.0.1`. They require neither AWS access nor a live model. For a live scan, follow [Configuration](CONFIGURATION.md).

## OpenWorker Harness Builder

For assisted development, install Claude Code or Codex and use the matching project skill. Neither CLI is required to run the assessor. Run the install command from the project root, or use the update command for an existing copy. Start a fresh session after either operation.

### Claude Code

```bash
# Install
npx @openworkerai/openworker-harness-builder --agent claude --project .
# Update
npx @openworkerai/openworker-harness-builder@latest --agent claude --project .
# Start a session
claude
```

Claude Code loads `.claude/skills/openworker-harness-builder/`. Invoke `/openworker-harness-builder`.

### Codex

```bash
# Install
npx @openworkerai/openworker-harness-builder --agent codex --project .
# Update
npx @openworkerai/openworker-harness-builder@latest --agent codex --project .
# Start a session
codex
```

Codex loads `.agents/skills/openworker-harness-builder/`. Invoke `$openworker-harness-builder`.

## References

- [OpenWorker](https://github.com/andrewyng/openworker)
- [Agent Harness Engineering – DeepLearning.AI](https://www.deeplearning.ai/courses/agent-harness-engineering)

## Local web verification

Run `npm test` for CLI and web backend checks. The
[mission tests](../test/mission.test.mjs) use private temporary directories
and synthetic listings. They exercise restart, spending approvals, batch
selection, timeout and cancellation without a provider account or AWS.
Run `node --test test/zip.test.mjs` for ZIP directory, integrity, security
and workflow coverage. The synthetic ZIP64 fixture places the directory
above 4 GiB using virtual offsets. It does not allocate a multi-GB file.
Run the [guided workflow tests](../test/workflow.test.mjs) separately
with `node --test test/workflow.test.mjs` or as part of the main suite.
They use local fixtures, including the bucket and provider checks. The
Firefox suite exercises manifest approval and the approved migration through
destination reconciliation and verified completion. Run the browser suite
separately to reduce contention. [Web fixtures](../test/fixture.mjs)
inject synthetic S3 transport and a scripted loopback provider. Tests of
external authentication intercept fetch before dispatch.

For the separate [headless browser test](../test/browser.mjs), use Firefox
and puppeteer-core 24.31.0. Set FIREFOX to the executable and, if installed
outside the checkout, PUPPETEER_MODULE to the absolute path of its ESM
puppeteer-core.js entry point. Run `node --test test/browser.mjs`.
This starts the same web server with fixtures, opens the printed-code login
flow programmatically and exercises a question, follow-up and reset. It
does not verify a live model. Keep that check separately authorised and use
synthetic storage only.

### Manual OpenAI check (AC-020)

After separate authorisation, run `node --env-file=.env test/live-web.mjs --live-openai`.
Open the printed loopback URL and use the private code. Confirm the scope
is `s3://synthetic-only/demo/`. The server supplies a fixed local listing
and rejects other storage operations. It uses the configured OpenAI model
and key. Questions, history and fixture metadata can reach OpenAI and incur
charges. Do not enter personal data.

Ask “How many zip files are there and how big are they in MB?” Check the
tool evidence for two files totalling 2,250,000 bytes (2.25 MB). Then ask
“What percentage of the total storage do they represent?” Expect 75% of
3,000,000 bytes. Record only redacted results and stop with Ctrl+C.
