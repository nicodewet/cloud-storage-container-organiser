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
  };
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(config.bucket)) throw new Error('S3_BUCKET is not a valid bucket name.');
  // Without the trailing slash, "photos" would also match "photos-private/".
  if (config.prefix && !config.prefix.endsWith('/')) throw new Error('S3_PREFIX must end with "/".');
  // These characters are wildcards or variables in IAM policies and would widen the scope.
  if (/[*?$]/.test(config.prefix)) throw new Error('S3_PREFIX must not contain *, ? or $.');
  if (!/^arn:aws:iam::\d{12}:role\/.+/.test(config.roleArn)) throw new Error('ASSESSOR_ROLE_ARN is not an IAM role ARN.');
  return config;
}

export function loadModelConfig(env = process.env) {
  const api = env.MODEL_API ?? 'anthropic';
  if (!['anthropic', 'openai'].includes(api)) throw new Error('MODEL_API must be "anthropic" or "openai".');
  const apiKeyEnv = api === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY';
  if (!env[apiKeyEnv]) throw new Error(`Missing ${apiKeyEnv}. Use "npm run scan" to run without a model.`);
  if (!env.MODEL_ID) throw new Error('Missing MODEL_ID.');
  return {
    model: env.MODEL_ID,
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
  executionMs: 300_000,
  transferBytes: 768 * 1024 * 1024,
  metadataBytes: 16 * 1024 * 1024,
  folderEntries: 100_000,
  contextBytes: 96 * 1024,
  responseBytes: 256 * 1024,
  stateBytes: 32 * 1024 * 1024,
});
