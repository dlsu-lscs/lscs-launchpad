import { APIError } from 'better-auth/api';
import { describe, expect, it } from 'vitest';
import { sanitizeReturnPath as sharedSanitize } from '@lscs-launchpad/shared';
import { sanitizeReturnPath as webSanitize } from '../../web/src/lib/safe-next.ts';
import { loadConfig } from '../src/config.ts';
import { createAuth, requireEligibleMember } from '../src/auth/better-auth.ts';
import type { LaunchpadDb } from '../src/db/pool.ts';
import { FixtureIdentityProvider } from '../src/identity/fixture-provider.ts';
import { IdentityUnavailableError } from '../src/identity/port.ts';
import type { IdentityPort } from '../src/identity/port.ts';

describe('Better Auth configuration, eligibility guard, and open-redirect defense', () => {
  it('enforces strict OWASP open-redirect filtering with exact shared/web parity', () => {
    const valid = [
      ['/services', '/services'],
      ['/services/reference-api', '/services/reference-api'],
      ['/deployments/123?tab=audit#events', '/deployments/123?tab=audit#events'],
    ] as const;
    for (const [input, expected] of valid) {
      expect(sharedSanitize(input)).toBe(expected);
      expect(webSanitize(input)).toBe(expected);
    }

    const attacks = [
      '',
      '   ',
      null,
      undefined,
      '//evil.example/phish',
      '///evil.example',
      '/\\evil.example',
      'https://evil.example',
      'http://127.0.0.1:3000/services',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      '/%0d%0aSet-Cookie:a=b',
      '/%2f%2fevil.example',
      '/\\@evil.example',
      'services/reference-api',
      '/%E0%A4%A',
    ];
    for (const bad of attacks) {
      expect(sharedSanitize(bad, '/services')).toBe('/services');
      expect(webSanitize(bad, '/services')).toBe('/services');
    }
  });

  it('fails closed in production when Better Auth / Google OAuth secrets or HTTPS URL are missing', () => {
    const baseProd = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
      ALLOWED_ORIGIN: 'https://launchpad.dlsu-lscs.org',
      IDENTITY_PROVIDER: 'core-v3',
      CORE_API_URL: 'https://v3.example.dlsu-lscs.org',
      CORE_API_KEY: 'lscs_prod_placeholder_key',
      EXECUTOR_MODE: 'dokploy',
      DOKPLOY_API_URL: 'https://dash.example.dlsu-lscs.org',
      DOKPLOY_API_KEY: 'dk-synthetic-placeholder',
      DOKPLOY_SERVICE_APP_MAP: '{"reference-api":"app-123"}',
      DOKPLOY_IMAGE_REPO_MAP: '{"reference-api":"ghcr.io/dlsu-lscs/reference-api"}',
    };

    expect(() => loadConfig(baseProd)).toThrow(/BETTER_AUTH_SECRET/);

    expect(() =>
      loadConfig({
        ...baseProd,
        BETTER_AUTH_SECRET: 'prod-placeholder-secret-at-least-32-chars!',
      })
    ).toThrow(/BETTER_AUTH_URL/);

    expect(() =>
      loadConfig({
        ...baseProd,
        BETTER_AUTH_SECRET: 'prod-placeholder-secret-at-least-32-chars!',
        BETTER_AUTH_URL: 'http://launchpad.dlsu-lscs.org',
      })
    ).toThrow(/https:\/\//);

    expect(() =>
      loadConfig({
        ...baseProd,
        BETTER_AUTH_SECRET: 'prod-placeholder-secret-at-least-32-chars!',
        BETTER_AUTH_URL: 'https://launchpad.dlsu-lscs.org',
      })
    ).toThrow(/GOOGLE_CLIENT_ID/);

    // Complete valid prod configuration succeeds.
    const ok = loadConfig({
      ...baseProd,
      BETTER_AUTH_SECRET: 'prod-placeholder-secret-at-least-32-chars!',
      BETTER_AUTH_URL: 'https://launchpad.dlsu-lscs.org',
      GOOGLE_CLIENT_ID: 'placeholder-client-id',
      GOOGLE_CLIENT_SECRET: 'placeholder-client-secret',
    });
    expect(ok.googleClientId).toBe('placeholder-client-id');
  });

  it('rejects partial Google OAuth credentials in any environment', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        GOOGLE_CLIENT_ID: 'only-id-set',
      })
    ).toThrow(/both be set or both omitted/);
  });

  it('enforces default-deny eligibility in Better Auth user creation hook with redirectable error codes', async () => {
    const identity = new FixtureIdentityProvider();

    const denialCases = [
      { email: 'alice.requester@dlsu.edu.ph', emailVerified: false },
      { email: 'outsider@gmail.com', emailVerified: true },
      { email: 'unknown@dlsu.edu.ph', emailVerified: true },
      // Core member without any Launchpad role MUST be denied identically (no enumeration).
      { email: 'member.only@dlsu.edu.ph', emailVerified: true },
    ];
    for (const user of denialCases) {
      let caught: unknown;
      try {
        await requireEligibleMember(identity, user);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(APIError);
      expect((caught as APIError).body?.code).toBe('not_a_member');
      expect((caught as APIError).body?.message).toBe('not_a_member');
    }

    // Eligible Launchpad officer passes.
    await expect(
      requireEligibleMember(identity, { email: 'alice.requester@dlsu.edu.ph', emailVerified: true })
    ).resolves.toBeUndefined();
  });

  it('maps IdentityUnavailableError to a 503 redirectable error code', async () => {
    const failingIdentity: IdentityPort = {
      mode: 'core-v3',
      lookupByEmail: async () => {
        throw new IdentityUnavailableError('Core v3 unreachable');
      },
      checkHealth: async () => ({ ok: false, provider: 'core-v3', reason: 'down' }),
    };

    let caught: unknown;
    try {
      await requireEligibleMember(failingIdentity, {
        email: 'alice.requester@dlsu.edu.ph',
        emailVerified: true,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(APIError);
    expect((caught as APIError).statusCode).toBe(503);
    expect((caught as APIError).body?.code).toBe('identity_unavailable');
  });

  it('configures Better Auth onAPIError.errorURL to the frontend /sign-in page', () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      ALLOWED_ORIGIN: 'https://launchpad.dev.app.dlsu-lscs.org',
      BETTER_AUTH_SECRET: 'test-secret-with-at-least-32-characters!!',
      BETTER_AUTH_URL: 'https://launchpad.dev.api.dlsu-lscs.org',
      IDENTITY_PROVIDER: 'fixture',
    });
    const auth = createAuth(config, {} as LaunchpadDb, new FixtureIdentityProvider());
    expect(auth.options.onAPIError?.errorURL).toBe('https://launchpad.dev.app.dlsu-lscs.org/sign-in');
  });
});
