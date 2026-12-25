# Cloud Storage Container Organiser

An agentic application for investigating, analysing and organising a cloud storage container and its contents, including files and folders. The application aims to understand existing storage structures, identify duplication and organisational problems, and develop evidence-based reorganisation plans.

## Development Setup

### Prerequisites

- Node.js and npm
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