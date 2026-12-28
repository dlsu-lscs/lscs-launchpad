import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { IdentityPrincipal } from '@lscs-launchpad/shared';
import type { AppConfig } from '../config.ts';
import type { LaunchpadDb } from '../db/pool.ts';
import * as schema from '../db/schema.ts';
import type { IdentityPort } from '../identity/port.ts';
import { AppError } from '../http/errors.ts';
import { assertLaunchpadAccess } from './authorize.ts';

/**
 * Controlled nonproduction fixture session helper matching dlsu-lscs/lscs-docs-api/src/db/dev-session.ts.
 * Writes real Better Auth `user` and `session` rows in PostgreSQL and signs the cookie using
 * Better Auth's exact HMAC-SHA256 base64 format so auth.api.getSession() validates it natively.
 *
 * Strictly forbidden in production or core-v3 mode.
 */
export async function createPostgresFixtureSession(options: {
  db: LaunchpadDb;
  config: AppConfig;
  identity: IdentityPort;
  email: string;
}): Promise<{ principal: IdentityPrincipal; signedCookieValue: string; token: string; sessionId: string }> {
  if (
    options.config.nodeEnv === 'production' ||
    options.config.identityProvider !== 'fixture' ||
    options.identity.mode !== 'fixture'
  ) {
    throw new AppError(403, 'FORBIDDEN', 'Fixture sessions are disabled outside nonproduction fixture mode.');
  }

  const cleanEmail = options.email.trim().toLowerCase();
  if (!cleanEmail.endsWith('@dlsu.edu.ph')) {
    throw new AppError(422, 'VALIDATION_ERROR', 'A valid @dlsu.edu.ph synthetic email is required.');
  }

  const principal = await options.identity.lookupByEmail(cleanEmail, { fresh: true });
  if (!principal) {
    throw new AppError(403, 'FORBIDDEN', 'Account is absent, inactive, or ineligible in the identity provider.');
  }
  assertLaunchpadAccess(principal);

  const [userRow] = await options.db
    .insert(schema.user)
    .values({
      id: principal.id,
      name: principal.fullName,
      email: principal.email,
      emailVerified: true,
    })
    .onConflictDoUpdate({
      target: schema.user.email,
      set: { name: principal.fullName, emailVerified: true, updatedAt: new Date() },
    })
    .returning({ id: schema.user.id });

  if (!userRow) {
    throw new AppError(500, 'INTERNAL_ERROR', 'Failed to persist fixture user record.');
  }

  const token = randomBytes(24).toString('hex');
  const sessionId = randomUUID();
  const expiresAt = new Date(Date.now() + options.config.sessionTtlSeconds * 1000);

  await options.db.insert(schema.session).values({
    id: sessionId,
    token,
    userId: userRow.id,
    expiresAt,
  });

  // Better Auth validates `${token}.${HMAC_SHA256_BASE64(token, secret)}` (URL-encoded).
  const signature = createHmac('sha256', options.config.betterAuthSecret)
    .update(token)
    .digest('base64');
  const signedCookieValue = encodeURIComponent(`${token}.${signature}`);

  return { principal, signedCookieValue, token, sessionId };
}
