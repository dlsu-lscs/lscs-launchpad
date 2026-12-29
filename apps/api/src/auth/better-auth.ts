import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { fromNodeHeaders } from 'better-auth/node';
import type { IncomingHttpHeaders } from 'node:http';
import type { AppConfig } from '../config.ts';
import type { LaunchpadDb } from '../db/pool.ts';
import * as schema from '../db/schema.ts';
import { IdentityUnavailableError } from '../identity/port.ts';
import type { IdentityPort } from '../identity/port.ts';
import { assertLaunchpadAccess } from './authorize.ts';

/** Distinct prefix so Launchpad, LSCS Docs, and Tech Dashboard can coexist on localhost. */
export const COOKIE_PREFIX = 'lscs-launchpad';
export const SESSION_COOKIE_NAME = `${COOKIE_PREFIX}.session_token`;

/**
 * Default-deny eligibility check called by Better Auth before creating a user record.
 * Google proves identity; LSCS Core proves active membership; Launchpad roles prove portal access.
 */
export async function requireEligibleMember(
  identity: IdentityPort,
  user: { email: string; emailVerified: boolean }
): Promise<void> {
  const email = user.email.trim().toLowerCase();
  if (!user.emailVerified || !email.endsWith('@dlsu.edu.ph')) {
    throw new APIError('FORBIDDEN', { code: 'not_a_member', message: 'not_a_member' });
  }
  let principal;
  try {
    principal = await identity.lookupByEmail(email, { fresh: true });
  } catch (err) {
    if (err instanceof IdentityUnavailableError) {
      throw new APIError('SERVICE_UNAVAILABLE', {
        code: 'identity_unavailable',
        message: 'identity_unavailable',
      });
    }
    throw err;
  }
  if (!principal) {
    throw new APIError('FORBIDDEN', { code: 'not_a_member', message: 'not_a_member' });
  }
  try {
    assertLaunchpadAccess(principal);
  } catch {
    throw new APIError('FORBIDDEN', { code: 'not_a_member', message: 'not_a_member' });
  }
}

export function createAuth(config: AppConfig, db: LaunchpadDb, identity: IdentityPort) {
  const googleConfigured = Boolean(config.googleClientId && config.googleClientSecret);

  return betterAuth({
    appName: 'LSCS Launchpad',
    baseURL: config.betterAuthUrl,
    basePath: '/api/auth',
    secret: config.betterAuthSecret,
    trustedOrigins: config.allowedOrigin ? [config.allowedOrigin] : [],
    ...(config.allowedOrigin
      ? { onAPIError: { errorURL: `${config.allowedOrigin}/sign-in` } }
      : {}),
    database: drizzleAdapter(db, { provider: 'pg', schema, transaction: true }),
    ...(googleConfigured
      ? {
          socialProviders: {
            google: {
              clientId: config.googleClientId!,
              clientSecret: config.googleClientSecret!,
              hd: 'dlsu.edu.ph',
              prompt: 'select_account',
            },
          },
        }
      : {}),
    session: {
      expiresIn: config.sessionTtlSeconds,
      updateAge: Math.min(60 * 60 * 24, Math.max(60, Math.floor(config.sessionTtlSeconds / 2))),
    },
    advanced: {
      cookiePrefix: COOKIE_PREFIX,
      disableOriginCheck: false,
      useSecureCookies: config.nodeEnv === 'production',
    },
    telemetry: { enabled: false },
    databaseHooks: {
      user: {
        create: {
          before: async (u) => {
            await requireEligibleMember(identity, {
              email: u.email,
              emailVerified: Boolean(u.emailVerified),
            });
          },
        },
      },
    },
  });
}

export type LaunchpadAuth = ReturnType<typeof createAuth>;

export async function getSessionEmail(
  auth: LaunchpadAuth,
  headers: IncomingHttpHeaders
): Promise<string | null> {
  const result = await auth.api.getSession({ headers: fromNodeHeaders(headers) });
  const email = result?.user?.email;
  return typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null;
}

export async function revokeSession(
  auth: LaunchpadAuth,
  headers: IncomingHttpHeaders
): Promise<void> {
  await auth.api.signOut({ headers: fromNodeHeaders(headers) });
}

export function formatSessionSetCookie(
  signedCookieValue: string,
  options: { maxAgeSeconds: number; secure: boolean }
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${signedCookieValue}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${options.maxAgeSeconds}`,
  ];
  if (options.secure) parts.push('Secure');
  return parts.join('; ');
}

export function formatSessionClearCookie(options: { secure: boolean }): string[] {
  const base = ['HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=0'];
  const unprefixed = [`${SESSION_COOKIE_NAME}=`, ...base, ...(options.secure ? ['Secure'] : [])].join('; ');
  if (!options.secure) return [unprefixed];
  // Better Auth prepends __Secure- when useSecureCookies is enabled in production.
  const securePrefixed = [`__Secure-${SESSION_COOKIE_NAME}=`, ...base, 'Secure'].join('; ');
  return [unprefixed, securePrefixed];
}
