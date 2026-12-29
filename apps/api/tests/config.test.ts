import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

describe('loadConfig (fail-closed guards)', () => {
  it('accepts valid nonproduction fixture config', () => {
    const cfg = loadConfig({
      NODE_ENV: 'development',
      PORT: '4100',
      IDENTITY_PROVIDER: 'fixture',
      ALLOWED_ORIGIN: 'http://127.0.0.1:3000',
    });
    expect(cfg.identityProvider).toBe('fixture');
    expect(cfg.port).toBe(4100);
    expect(cfg.allowedOrigin).toBe('http://127.0.0.1:3000');
  });

  it('rejects IDENTITY_PROVIDER=fixture in production', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://app:pass@db:5432/launchpad',
        ALLOWED_ORIGIN: 'https://launchpad.dlsu-lscs.org',
        IDENTITY_PROVIDER: 'fixture',
      })
    ).toThrow(/fixture is forbidden/i);
  });

  it('rejects production without DATABASE_URL or ALLOWED_ORIGIN', () => {
    const dokployEnv = {
      EXECUTOR_MODE: 'dokploy',
      DOKPLOY_API_URL: 'https://dash.example.dlsu-lscs.org',
      DOKPLOY_API_KEY: 'dk-synthetic-placeholder',
      DOKPLOY_SERVICE_APP_MAP: '{"reference-api":"app-123"}',
      DOKPLOY_IMAGE_REPO_MAP: '{"reference-api":"ghcr.io/dlsu-lscs/reference-api"}',
    };
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        IDENTITY_PROVIDER: 'core-v3',
        CORE_API_URL: 'https://core-v3.dlsu-lscs.org',
        CORE_API_KEY: 'lscs_0123456789abcdef0123',
        ...dokployEnv,
      })
    ).toThrow(/DATABASE_URL/i);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://app:pass@db:5432/launchpad',
        IDENTITY_PROVIDER: 'core-v3',
        CORE_API_URL: 'https://core-v3.dlsu-lscs.org',
        CORE_API_KEY: 'lscs_0123456789abcdef0123',
        ...dokployEnv,
      })
    ).toThrow(/ALLOWED_ORIGIN/i);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://app:pass@db:5432/launchpad',
        ALLOWED_ORIGIN: 'http://launchpad.dlsu-lscs.org',
        IDENTITY_PROVIDER: 'core-v3',
        CORE_API_URL: 'https://core-v3.dlsu-lscs.org',
        CORE_API_KEY: 'lscs_0123456789abcdef0123',
        ...dokployEnv,
      })
    ).toThrow(/ALLOWED_ORIGIN must use https/i);
  });

  it('rejects legacy Core v1 hostname when IDENTITY_PROVIDER=core-v3', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        IDENTITY_PROVIDER: 'core-v3',
        CORE_API_URL: 'https://core.api.dlsu-lscs.org',
        CORE_API_KEY: 'lscs_0123456789abcdef0123',
      })
    ).toThrow(/legacy Core v1/i);
  });

  it('rejects core-v3 without https:// outside loopback tests', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        IDENTITY_PROVIDER: 'core-v3',
        CORE_API_URL: 'http://core-v3.internal',
        CORE_API_KEY: 'lscs_0123456789abcdef0123',
      })
    ).toThrow(/https:\/\//i);
  });

  it('rejects core-v3 without opaque lscs_ key prefix', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        IDENTITY_PROVIDER: 'core-v3',
        CORE_API_URL: 'http://127.0.0.1:8080',
        CORE_API_KEY: 'eyJhbGciOiJIUzI1NiJ9.legacyjwt.sig',
      })
    ).toThrow(/lscs_/i);
  });

  it('fails closed on fixture executor or disabled digest enforcement in production', () => {
    const baseProd = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://app:pass@db:5432/launchpad',
      ALLOWED_ORIGIN: 'https://launchpad.dlsu-lscs.org',
      BETTER_AUTH_SECRET: 'synthetic-test-only-config-check-32chars!',
      BETTER_AUTH_URL: 'https://launchpad-api.dlsu-lscs.org',
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
      IDENTITY_PROVIDER: 'core-v3',
      CORE_API_URL: 'https://core-v3.example.dlsu-lscs.org',
      CORE_API_KEY: 'lscs_0123456789abcdef0123',
    };
    expect(() => loadConfig({ ...baseProd, EXECUTOR_MODE: 'fixture' })).toThrow(/EXECUTOR_MODE=fixture is forbidden/i);
    expect(() =>
      loadConfig({
        ...baseProd,
        EXECUTOR_MODE: 'dokploy',
        DOKPLOY_API_URL: 'https://dash.example.dlsu-lscs.org',
        DOKPLOY_API_KEY: 'dk-synthetic-placeholder',
        DOKPLOY_SERVICE_APP_MAP: '{"reference-api":"app-123"}',
        DOKPLOY_IMAGE_REPO_MAP: '{"reference-api":"ghcr.io/dlsu-lscs/reference-api"}',
        REQUIRE_ARTIFACT_DIGEST: 'false',
      })
    ).toThrow(/REQUIRE_ARTIFACT_DIGEST/i);
  });

  it('validates EXECUTOR_MODE=dokploy URL, key, and service-to-app map', () => {
    expect(() =>
      loadConfig({ NODE_ENV: 'development', EXECUTOR_MODE: 'dokploy' })
    ).toThrow(/DOKPLOY_API_URL/i);

    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        EXECUTOR_MODE: 'dokploy',
        DOKPLOY_API_URL: 'http://dash.example.dlsu-lscs.org',
        DOKPLOY_API_KEY: 'dk-synthetic-placeholder',
        DOKPLOY_SERVICE_APP_MAP: '{"reference-api":"app-123"}',
        DOKPLOY_IMAGE_REPO_MAP: '{"reference-api":"ghcr.io/dlsu-lscs/reference-api"}',
      })
    ).toThrow(/https:\/\//i);

    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        EXECUTOR_MODE: 'dokploy',
        DOKPLOY_API_URL: 'http://127.0.0.1:3000',
        DOKPLOY_API_KEY: 'dk-synthetic-placeholder',
      })
    ).toThrow(/DOKPLOY_SERVICE_APP_MAP/i);

    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        EXECUTOR_MODE: 'dokploy',
        DOKPLOY_API_URL: 'http://127.0.0.1:3000',
        DOKPLOY_API_KEY: 'dk-synthetic-placeholder',
        DOKPLOY_SERVICE_APP_MAP: '{"reference-api":"dok-app-01"}',
      })
    ).toThrow(/DOKPLOY_IMAGE_REPO_MAP/i);

    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        EXECUTOR_MODE: 'dokploy',
        DOKPLOY_API_URL: 'http://127.0.0.1:3000',
        DOKPLOY_API_KEY: 'dk-synthetic-placeholder',
        DOKPLOY_SERVICE_APP_MAP: '{"reference-api":"dok-app-01"}',
        DOKPLOY_IMAGE_REPO_MAP: '{"reference-api":"ghcr.io/dlsu-lscs/reference-api:latest"}',
      })
    ).toThrow(/DOKPLOY_IMAGE_REPO_MAP/i);

    const cfg = loadConfig({
      NODE_ENV: 'test',
      EXECUTOR_MODE: 'dokploy',
      DOKPLOY_API_URL: 'https://dash.example.dlsu-lscs.org/',
      DOKPLOY_API_KEY: 'dk-synthetic-placeholder',
      DOKPLOY_SERVICE_APP_MAP: '{"reference-api":"dok-app-01"}',
      DOKPLOY_IMAGE_REPO_MAP: '{"reference-api":"ghcr.io/dlsu-lscs/reference-api"}',
      CORE_V3_TEAM_MAP: '{"committee:SI":["reference-team"]}',
    });
    expect(cfg.executorMode).toBe('dokploy');
    expect(cfg.requireArtifactDigest).toBe(true);
    expect(cfg.dokployApiUrl).toBe('https://dash.example.dlsu-lscs.org');
    expect(cfg.dokployAppMap).toEqual({ 'reference-api': 'dok-app-01' });
    expect(cfg.dokployImageRepoMap).toEqual({ 'reference-api': 'ghcr.io/dlsu-lscs/reference-api' });
    expect(cfg.coreV3TeamMap).toEqual({ 'committee:SI': ['reference-team'] });
  });

  it('allows EXECUTOR_MODE=disabled in production without Dokploy credentials while keeping digest enforcement on', () => {
    const cfg = loadConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://app:pass@db:5432/launchpad',
      ALLOWED_ORIGIN: 'https://launchpad.dev.app.dlsu-lscs.org',
      BETTER_AUTH_SECRET: 'synthetic-test-only-config-check-32chars!',
      BETTER_AUTH_URL: 'https://launchpad.dev.api.dlsu-lscs.org',
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
      IDENTITY_PROVIDER: 'core-v3',
      CORE_API_URL: 'https://core.dev.api.dlsu-lscs.org',
      CORE_API_KEY: 'lscs_0123456789abcdef0123',
      EXECUTOR_MODE: 'disabled',
    });
    expect(cfg.executorMode).toBe('disabled');
    expect(cfg.dokployApiUrl).toBeNull();
    expect(cfg.dokployApiKey).toBeNull();
    expect(cfg.requireArtifactDigest).toBe(true);
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://app:pass@db:5432/launchpad',
        ALLOWED_ORIGIN: 'https://launchpad.dev.app.dlsu-lscs.org',
        BETTER_AUTH_SECRET: 'synthetic-test-only-config-check-32chars!',
        BETTER_AUTH_URL: 'https://launchpad.dev.api.dlsu-lscs.org',
        GOOGLE_CLIENT_ID: 'client-id',
        GOOGLE_CLIENT_SECRET: 'client-secret',
        IDENTITY_PROVIDER: 'core-v3',
        CORE_API_URL: 'https://core.dev.api.dlsu-lscs.org',
        CORE_API_KEY: 'lscs_0123456789abcdef0123',
        EXECUTOR_MODE: 'disabled',
        REQUIRE_ARTIFACT_DIGEST: 'false',
      })
    ).toThrow(/REQUIRE_ARTIFACT_DIGEST/i);
  });
});
