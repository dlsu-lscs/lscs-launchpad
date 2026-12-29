import pino from 'pino';
import type { DestinationStream, Logger } from 'pino';

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'req.headers["x-launchpad-test-email"]',
  'res.headers["set-cookie"]',
  'authorization',
  'cookie',
  'set-cookie',
  'token',
  'accessToken',
  'refreshToken',
  'secret',
  'sessionSecret',
  'SESSION_SECRET',
  'betterAuthSecret',
  'BETTER_AUTH_SECRET',
  'googleClientSecret',
  'GOOGLE_CLIENT_SECRET',
  'password',
  'apiKey',
  'coreApiKey',
  'CORE_API_KEY',
  'dokployApiKey',
  'DOKPLOY_API_KEY',
  'databaseUrl',
  'DATABASE_URL',
  'MIGRATION_DATABASE_URL',
  '*.authorization',
  '*.cookie',
  '*.token',
  '*.secret',
  '*.sessionSecret',
  '*.password',
  '*.apiKey',
  '*.coreApiKey',
  '*.dokployApiKey',
  '*.databaseUrl',
];

export function createLogger(options: { level?: string; destination?: DestinationStream } = {}): Logger {
  const pinoOptions: pino.LoggerOptions = {
    level: options.level ?? 'info',
    base: { service: 'lscs-launchpad-api' },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]',
    },
  };
  return options.destination ? pino(pinoOptions, options.destination) : pino(pinoOptions);
}
