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
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        IDENTITY_PROVIDER: 'core-v3',
        CORE_API_URL: 'https://core-v3.dlsu-lscs.org',
        CORE_API_KEY: 'lscs_0123456789abcdef0123',
      })
    ).toThrow(/DATABASE_URL/i);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://app:pass@db:5432/launchpad',
        IDENTITY_PROVIDER: 'core-v3',
        CORE_API_URL: 'https://core-v3.dlsu-lscs.org',
        CORE_API_KEY: 'lscs_0123456789abcdef0123',
      })
    ).toThrow(/ALLOWED_ORIGIN/i);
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
});
