function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function optional(name: string): string | undefined {
  return process.env[name] || undefined;
}

function positiveInteger(name: string, fallback: number): number {
  const value = process.env[name];
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: required('DATABASE_URL'),
  adminEmail: required('ADMIN_EMAIL'),
  adminPassword: required('ADMIN_PASSWORD'),
  jwtSecret: required('JWT_SECRET'),
  simIntervalMs: Math.max(10, Math.min(3000, Number(process.env.SIM_INTERVAL_MS ?? 2500))),
  ballRetentionDays: positiveInteger('BALL_RETENTION_DAYS', 5),
  llmBaseUrl: optional('LLM_BASE_URL'),
  llmApiKey: optional('LLM_API_KEY'),
  llmModel: optional('LLM_MODEL'),
  llmFallbackBaseUrl: optional('LLM_FALLBACK_BASE_URL'),
  llmFallbackApiKey: optional('LLM_FALLBACK_API_KEY'),
  llmFallbackModel: optional('LLM_FALLBACK_MODEL'),
  llmRpm: positiveInteger('LLM_RPM', 60),
  llmRpd: positiveInteger('LLM_RPD', 1000),
  redisUrl: optional('REDIS_URL'),
};
