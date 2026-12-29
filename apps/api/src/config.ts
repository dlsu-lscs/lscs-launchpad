import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { IdentityProviderModeSchema } from '@lscs-launchpad/shared';

const LEGACY_CORE_V1_HOST = 'core.api.dlsu-lscs.org';

const SERVICE_ID_RE = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
const IMAGE_REPO_RE = /^[a-z0-9]+([._-][a-z0-9]+)*(:[0-9]+)?(\/[a-z0-9]+([._-][a-z0-9]+)*)+$/;
const StringMapSchema = z.record(z.string().regex(SERVICE_ID_RE), z.string().min(1).max(128));
const ImageRepoMapSchema = z.record(
  z.string().regex(SERVICE_ID_RE),
  z.string().regex(IMAGE_REPO_RE, 'Expected registry/repository path without tag or digest.')
);
const TeamMapSchema = z.record(z.string().min(1).max(64), z.array(z.string().regex(SERVICE_ID_RE)).min(1));

function parseJsonEnv<T>(name: string, raw: string | undefined, schema: z.ZodType<T>, fallback: T): T {
  if (!raw) return fallback;
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    throw new Error(`Invalid configuration: ${name} must be valid JSON.`);
  }
  const result = schema.safeParse(parsedJson);
  if (!result.success) {
    throw new Error(`Invalid configuration: ${name} has an invalid schema.`);
  }
  return result.data;
}

const RawEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  ALLOWED_ORIGIN: z.string().url().optional(),
  DATABASE_URL: z
    .string()
    .refine((v) => v.startsWith('postgres://') || v.startsWith('postgresql://'), {
      message: 'DATABASE_URL must be a postgres:// or postgresql:// connection URI.',
    })
    .optional(),
  MIGRATION_DATABASE_URL: z
    .string()
    .refine((v) => v.startsWith('postgres://') || v.startsWith('postgresql://'), {
      message: 'MIGRATION_DATABASE_URL must be a postgres:// or postgresql:// connection URI.',
    })
    .optional(),
  IDENTITY_PROVIDER: IdentityProviderModeSchema.default('fixture'),
  CORE_API_URL: z.string().url().optional(),
  CORE_API_KEY: z.string().optional(),
  CORE_V3_TEAM_MAP: z.string().optional(),
  EXECUTOR_MODE: z.enum(['fixture', 'dokploy', 'disabled']).default('fixture'),
  DOKPLOY_API_URL: z.string().url().optional(),
  DOKPLOY_API_KEY: z.string().min(1).optional(),
  DOKPLOY_SERVICE_APP_MAP: z.string().optional(),
  DOKPLOY_IMAGE_REPO_MAP: z.string().optional(),
  REQUIRE_ARTIFACT_DIGEST: z.enum(['true', 'false']).optional(),
  BETTER_AUTH_SECRET: z.string().min(32, 'BETTER_AUTH_SECRET must be at least 32 characters.').optional(),
  BETTER_AUTH_URL: z.string().url().optional(),
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters.').optional(),
  SESSION_TTL_SECONDS: z.coerce.number().int().min(300).max(86_400).default(28_800),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3_600_000).default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(10_000).default(120),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type AppConfig = {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  allowedOrigin: string | null;
  databaseUrl: string | null;
  migrationDatabaseUrl: string | null;
  identityProvider: 'fixture' | 'core-v3';
  coreApiUrl: string | null;
  coreApiKey: string | null;
  coreV3TeamMap: Readonly<Record<string, ReadonlyArray<string>>>;
  executorMode: 'fixture' | 'dokploy' | 'disabled';
  dokployApiUrl: string | null;
  dokployApiKey: string | null;
  dokployAppMap: Readonly<Record<string, string>>;
  dokployImageRepoMap: Readonly<Record<string, string>>;
  requireArtifactDigest: boolean;
  betterAuthSecret: string;
  betterAuthUrl: string;
  googleClientId: string | null;
  googleClientSecret: string | null;
  sessionTtlSeconds: number;
  rateLimitWindowMs: number;
  rateLimitMax: number;
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
};

function cleanEmpty(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const normalized = {
    NODE_ENV: cleanEmpty(env['NODE_ENV']),
    HOST: cleanEmpty(env['HOST']),
    PORT: cleanEmpty(env['PORT']),
    ALLOWED_ORIGIN: cleanEmpty(env['ALLOWED_ORIGIN']),
    DATABASE_URL: cleanEmpty(env['DATABASE_URL']),
    MIGRATION_DATABASE_URL: cleanEmpty(env['MIGRATION_DATABASE_URL']),
    IDENTITY_PROVIDER: cleanEmpty(env['IDENTITY_PROVIDER']),
    CORE_API_URL: cleanEmpty(env['CORE_API_URL']),
    CORE_API_KEY: cleanEmpty(env['CORE_API_KEY']),
    CORE_V3_TEAM_MAP: cleanEmpty(env['CORE_V3_TEAM_MAP']),
    EXECUTOR_MODE: cleanEmpty(env['EXECUTOR_MODE']),
    DOKPLOY_API_URL: cleanEmpty(env['DOKPLOY_API_URL']),
    DOKPLOY_API_KEY: cleanEmpty(env['DOKPLOY_API_KEY']),
    DOKPLOY_SERVICE_APP_MAP: cleanEmpty(env['DOKPLOY_SERVICE_APP_MAP']),
    DOKPLOY_IMAGE_REPO_MAP: cleanEmpty(env['DOKPLOY_IMAGE_REPO_MAP']),
    REQUIRE_ARTIFACT_DIGEST: cleanEmpty(env['REQUIRE_ARTIFACT_DIGEST']),
    BETTER_AUTH_SECRET: cleanEmpty(env['BETTER_AUTH_SECRET']),
    BETTER_AUTH_URL: cleanEmpty(env['BETTER_AUTH_URL']),
    GOOGLE_CLIENT_ID: cleanEmpty(env['GOOGLE_CLIENT_ID']),
    GOOGLE_CLIENT_SECRET: cleanEmpty(env['GOOGLE_CLIENT_SECRET']),
    SESSION_SECRET: cleanEmpty(env['SESSION_SECRET']),
    SESSION_TTL_SECONDS: cleanEmpty(env['SESSION_TTL_SECONDS']),
    RATE_LIMIT_WINDOW_MS: cleanEmpty(env['RATE_LIMIT_WINDOW_MS']),
    RATE_LIMIT_MAX: cleanEmpty(env['RATE_LIMIT_MAX']),
    LOG_LEVEL: cleanEmpty(env['LOG_LEVEL']),
  };

  const parsed = RawEnvSchema.safeParse(normalized);
  if (!parsed.success) {
    const summary = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${summary}`);
  }

  const data = parsed.data;

  // Fail closed: fixture identity and fixture executor MUST never run in production.
  if (data.NODE_ENV === 'production' && data.IDENTITY_PROVIDER === 'fixture') {
    throw new Error('Invalid configuration: IDENTITY_PROVIDER=fixture is forbidden when NODE_ENV=production.');
  }

  if (data.NODE_ENV === 'production' && data.EXECUTOR_MODE === 'fixture') {
    throw new Error('Invalid configuration: EXECUTOR_MODE=fixture is forbidden when NODE_ENV=production.');
  }

  if (data.NODE_ENV === 'production' && data.REQUIRE_ARTIFACT_DIGEST === 'false') {
    throw new Error('Invalid configuration: REQUIRE_ARTIFACT_DIGEST cannot be disabled when NODE_ENV=production.');
  }

  if (data.NODE_ENV === 'production' && !data.DATABASE_URL) {
    throw new Error('Invalid configuration: DATABASE_URL is required when NODE_ENV=production.');
  }

  if (data.NODE_ENV === 'production' && !data.ALLOWED_ORIGIN) {
    throw new Error('Invalid configuration: ALLOWED_ORIGIN is required when NODE_ENV=production.');
  }

  if (data.NODE_ENV === 'production' && new URL(data.ALLOWED_ORIGIN!).protocol !== 'https:') {
    throw new Error('Invalid configuration: ALLOWED_ORIGIN must use https:// when NODE_ENV=production.');
  }

  if (data.NODE_ENV === 'production' && !data.BETTER_AUTH_SECRET) {
    throw new Error('Invalid configuration: BETTER_AUTH_SECRET (>= 32 chars) is required when NODE_ENV=production.');
  }

  if (data.NODE_ENV === 'production') {
    if (!data.BETTER_AUTH_URL) {
      throw new Error('Invalid configuration: BETTER_AUTH_URL is required when NODE_ENV=production.');
    }
    const authUrl = new URL(data.BETTER_AUTH_URL);
    if (authUrl.protocol !== 'https:') {
      throw new Error('Invalid configuration: BETTER_AUTH_URL must use https:// when NODE_ENV=production.');
    }
    if (!data.GOOGLE_CLIENT_ID || !data.GOOGLE_CLIENT_SECRET) {
      throw new Error(
        'Invalid configuration: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required when NODE_ENV=production.'
      );
    }
  }

  if (Boolean(data.GOOGLE_CLIENT_ID) !== Boolean(data.GOOGLE_CLIENT_SECRET)) {
    throw new Error(
      'Invalid configuration: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must either both be set or both omitted.'
    );
  }

  if (data.IDENTITY_PROVIDER === 'core-v3') {
    if (!data.CORE_API_URL) {
      throw new Error('Invalid configuration: CORE_API_URL is required when IDENTITY_PROVIDER=core-v3.');
    }
    const coreUrl = new URL(data.CORE_API_URL);
    const isLoopbackHttp =
      data.NODE_ENV === 'test' &&
      coreUrl.protocol === 'http:' &&
      (coreUrl.hostname === '127.0.0.1' || coreUrl.hostname === 'localhost');
    if (coreUrl.protocol !== 'https:' && !isLoopbackHttp) {
      throw new Error('Invalid configuration: CORE_API_URL must use https:// outside local loopback tests.');
    }
    if (coreUrl.hostname.toLowerCase() === LEGACY_CORE_V1_HOST) {
      throw new Error(
        `Invalid configuration: ${LEGACY_CORE_V1_HOST} is verified as legacy Core v1 (Go/JWT) and cannot be used as IDENTITY_PROVIDER=core-v3.`
      );
    }
    if (!data.CORE_API_KEY || !data.CORE_API_KEY.startsWith('lscs_') || data.CORE_API_KEY.length < 16) {
      throw new Error(
        'Invalid configuration: CORE_API_KEY must be an opaque Core v3 key starting with "lscs_".'
      );
    }
  }

  const coreV3TeamMap = parseJsonEnv('CORE_V3_TEAM_MAP', data.CORE_V3_TEAM_MAP, TeamMapSchema, {});
  const dokployAppMap = parseJsonEnv('DOKPLOY_SERVICE_APP_MAP', data.DOKPLOY_SERVICE_APP_MAP, StringMapSchema, {});
  const dokployImageRepoMap = parseJsonEnv('DOKPLOY_IMAGE_REPO_MAP', data.DOKPLOY_IMAGE_REPO_MAP, ImageRepoMapSchema, {});

  if (data.EXECUTOR_MODE === 'dokploy') {
    if (!data.DOKPLOY_API_URL) {
      throw new Error('Invalid configuration: DOKPLOY_API_URL is required when EXECUTOR_MODE=dokploy.');
    }
    const dokUrl = new URL(data.DOKPLOY_API_URL);
    const isLoopbackHttp =
      data.NODE_ENV === 'test' &&
      dokUrl.protocol === 'http:' &&
      (dokUrl.hostname === '127.0.0.1' || dokUrl.hostname === 'localhost' || dokUrl.hostname === '::1');
    if (dokUrl.protocol !== 'https:' && !isLoopbackHttp) {
      throw new Error('Invalid configuration: DOKPLOY_API_URL must use https:// outside local loopback tests.');
    }
    if (!data.DOKPLOY_API_KEY) {
      throw new Error('Invalid configuration: DOKPLOY_API_KEY is required when EXECUTOR_MODE=dokploy.');
    }
    if (Object.keys(dokployAppMap).length === 0) {
      throw new Error(
        'Invalid configuration: DOKPLOY_SERVICE_APP_MAP must map at least one serviceId to a Dokploy applicationId when EXECUTOR_MODE=dokploy.'
      );
    }
    if (Object.keys(dokployImageRepoMap).length === 0) {
      throw new Error(
        'Invalid configuration: DOKPLOY_IMAGE_REPO_MAP must map at least one serviceId to an immutable OCI image repository when EXECUTOR_MODE=dokploy.'
      );
    }
  }

  const requireArtifactDigest =
    data.REQUIRE_ARTIFACT_DIGEST === 'true'
      ? true
      : data.REQUIRE_ARTIFACT_DIGEST === 'false'
        ? false
        : data.EXECUTOR_MODE === 'dokploy' || data.EXECUTOR_MODE === 'disabled' || data.NODE_ENV === 'production';

  const allowedOrigin = data.ALLOWED_ORIGIN ? new URL(data.ALLOWED_ORIGIN).origin : null;
  const defaultAuthUrl = `http://127.0.0.1:${data.PORT}`;

  return {
    nodeEnv: data.NODE_ENV,
    host: data.HOST,
    port: data.PORT,
    allowedOrigin,
    databaseUrl: data.DATABASE_URL ?? null,
    migrationDatabaseUrl: data.MIGRATION_DATABASE_URL ?? data.DATABASE_URL ?? null,
    identityProvider: data.IDENTITY_PROVIDER,
    coreApiUrl: data.CORE_API_URL ? data.CORE_API_URL.replace(/\/+$/, '') : null,
    coreApiKey: data.CORE_API_KEY ?? null,
    coreV3TeamMap,
    executorMode: data.EXECUTOR_MODE,
    dokployApiUrl: data.DOKPLOY_API_URL ? data.DOKPLOY_API_URL.replace(/\/+$/, '') : null,
    dokployApiKey: data.DOKPLOY_API_KEY ?? null,
    dokployAppMap,
    dokployImageRepoMap,
    requireArtifactDigest,
    // Nonproduction ephemeral CSPRNG secret when unset — never hardcoded.
    betterAuthSecret:
      data.BETTER_AUTH_SECRET ?? data.SESSION_SECRET ?? randomBytes(32).toString('base64url'),
    betterAuthUrl: (data.BETTER_AUTH_URL ?? defaultAuthUrl).replace(/\/+$/, ''),
    googleClientId: data.GOOGLE_CLIENT_ID ?? null,
    googleClientSecret: data.GOOGLE_CLIENT_SECRET ?? null,
    sessionTtlSeconds: data.SESSION_TTL_SECONDS,
    rateLimitWindowMs: data.RATE_LIMIT_WINDOW_MS,
    rateLimitMax: data.RATE_LIMIT_MAX,
    logLevel: data.LOG_LEVEL,
  };
}
