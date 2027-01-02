// All limits live here, in code. The model can neither see nor change them.
export const LIMITS = Object.freeze({
  maxObjects: 50_000,
  maxS3Requests: 300, // every HTTP attempt counts, including SDK retries
  maxDownloadBytes: 500 * 1024 * 1024, // total, for duplicate verification
  maxToolCalls: 40,
  maxToolResultChars: 24_000,
  maxModelCalls: 20,
  maxOutputTokens: 24_000,
  maxOutputTokensPerCall: 8_192,
  maxInputTokens: 400_000, // cumulative; the run is cancelled once exceeded
});

export function loadConfig(env = process.env) {
  const need = name => {
    if (!env[name]) throw new Error(`Missing ${name}. Copy .env.example to .env and fill it in.`);
    return env[name];
  };
  const config = {
    bucket: need('S3_BUCKET'),
    prefix: env.S3_PREFIX ?? '',
    region: need('AWS_REGION'),
    roleArn: need('ASSESSOR_ROLE_ARN'),
    ...(env.DESTINATION_EXECUTOR_ROLE_ARN && { destinationRoleArn:env.DESTINATION_EXECUTOR_ROLE_ARN }),
  };
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(config.bucket)) throw new Error('S3_BUCKET is not a valid bucket name.');
  // Without the trailing slash, "photos" would also match "photos-private/".
  if (config.prefix && !config.prefix.endsWith('/')) throw new Error('S3_PREFIX must end with "/".');
  // These characters are wildcards or variables in IAM policies and would widen the scope.
  if (/[*?$]/.test(config.prefix)) throw new Error('S3_PREFIX must not contain *, ? or $.');
  if (!/^arn:aws:iam::\d{12}:role\/.+/.test(config.roleArn)) throw new Error('ASSESSOR_ROLE_ARN is not an IAM role ARN.');
  if (config.destinationRoleArn && (!/^arn:aws:iam::\d{12}:role\/.+/.test(config.destinationRoleArn) || config.destinationRoleArn === config.roleArn))
    throw new Error('DESTINATION_EXECUTOR_ROLE_ARN must name a separate IAM role.');
  return config;
}

export function loadModelConfig(env = process.env, { optional = false } = {}) {
  const api = env.MODEL_API ?? 'openai';
  if (!['anthropic', 'openai'].includes(api)) throw new Error('MODEL_API must be "anthropic" or "openai".');
  const apiKeyEnv = api === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY';
  if (!optional && !env[apiKeyEnv]) throw new Error(`Missing ${apiKeyEnv}. Use "npm run scan" to run without a model.`);
  if (!optional && !env.MODEL_ID) throw new Error('Missing MODEL_ID.');
  return {
    model: env.MODEL_ID ?? '',
    provider: {
      name: api,
      api: api === 'anthropic' ? 'anthropic' : 'responses',
      ...(api === 'openai' && { baseUrl: 'https://api.openai.com/v1' }),
      credentials: { apiKeyEnv, storage: 'memory' },
    },
  };
}

export const WEB_LIMITS = Object.freeze({
  ...LIMITS,
  maxOutputTokensPerCall: 1536,
  ...webPolicy(),
  executionMs: 7 * 24 * 3600_000,
  turnMs: 30 * 60_000,
  turnModelCalls: 20,
  turnTools: 40,
  maxToolCalls: 4_000,
  maxModelCalls: 2_000,
  maxInputTokens: 40_000_000,
  maxOutputTokens: 2_400_000,
  maxDownloadBytes: 1_000_000_000_000, // 1 TB, decimal
  transferBytes: 1_100_000_000_000, // includes downloads and other network traffic
  metadataBytes: 16 * 1024 * 1024,
  folderEntries: 100_000,
  contextBytes: 96 * 1024,
  initialResponseBytes: 256 * 1024,
  responseBytes: 16 * 1024 * 1024,
  stateBytes: 32 * 1024 * 1024,
});

// Decimal rates are planning inputs. Store reservations in integer nano-USD.
export function webPolicy(env = {}) {
  function setting(name, fallback, max = 1e6, integral = false) {
    const raw = env[name] ?? String(fallback);
    const value = Number(raw);
    if (!/^\d+(\.\d{1,9})?$/.test(raw) || value > max || (integral && (!Number.isInteger(value) || value < 1)))
      throw new Error('Invalid setting ' + name);
    return value;
  }
  return {
    awsBudget: setting('AWS_BUDGET_USD', 10), modelBudget: setting('MODEL_BUDGET_USD', 5),
    listRate: setting('S3_LIST_USD_PER_1000', 0.01),
    inputRate: setting('MODEL_INPUT_USD_PER_MILLION', 5), outputRate: setting('MODEL_OUTPUT_USD_PER_MILLION', 20),
    maxS3Requests: setting('AWS_REQUEST_LIMIT', 1_000_000, 10_000_000, true),
    requestMs: setting('REQUEST_TIMEOUT_SECONDS', 120, 3600, true) * 1000,
    inventoryDiskBytes: setting('INVENTORY_DISK_GB', 4, 100, true) * 1e9,
  };
}
