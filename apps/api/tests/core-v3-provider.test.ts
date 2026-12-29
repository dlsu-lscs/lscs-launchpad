import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CoreV3IdentityProvider, createCoreV3TeamResolver } from '../src/identity/core-v3-provider.ts';
import { IdentityUnavailableError } from '../src/identity/port.ts';

let mode: 'ok' | 'absent' | 'error500' | 'badjson' | 'timeout' | 'v1health' = 'ok';
let lastAuthHeader: string | undefined;
let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    lastAuthHeader = req.headers.authorization;
    if (req.url === '/health') {
      if (mode === 'v1health') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'missing or malformed jwt' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }

    if (req.url === '/member' && req.method === 'POST') {
      if (mode === 'timeout') {
        setTimeout(() => {
          if (!res.writableEnded) res.end();
        }, 500);
        return;
      }
      if (mode === 'absent') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not an LSCS member', state: 'absent' }));
        return;
      }
      if (mode === 'error500') {
        res.writeHead(500);
        res.end('boom');
        return;
      }
      if (mode === 'badjson') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{not-json');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: '22222222-2222-4222-8222-222222222201',
          email: 'officer@dlsu.edu.ph',
          full_name: 'Synthetic Officer',
          position_id: 'JO',
          committee_id: 'SI',
          division_id: 'TECH',
          roles: ['member'], // Generic Core membership — NOT a Launchpad deploy role
          extra_sensitive_field: 'should-be-stripped',
        })
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Expected TCP address');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('CoreV3IdentityProvider (loopback contract)', () => {
  it('validates ToolMember, strips unknown fields, and does not infer Launchpad roles from Core membership', async () => {
    mode = 'ok';
    const provider = new CoreV3IdentityProvider({
      baseUrl,
      apiKey: 'lscs_synthetic_test_key_0001',
      timeoutMs: 150,
    });
    const principal = await provider.lookupByEmail('officer@dlsu.edu.ph', { fresh: true });
    expect(lastAuthHeader).toBe('Bearer lscs_synthetic_test_key_0001');
    expect(principal).not.toBeNull();
    expect(principal?.id).toBe('22222222-2222-4222-8222-222222222201');
    expect(principal?.launchpadRoles).toEqual([]);
    expect(principal?.teams).toEqual([]);
    expect('extra_sensitive_field' in (principal as Record<string, unknown>)).toBe(false);
  });

  it('returns null on 404 absent member and rejects non-dlsu email locally', async () => {
    mode = 'absent';
    const provider = new CoreV3IdentityProvider({ baseUrl, apiKey: 'lscs_synthetic_test_key_0001' });
    expect(await provider.lookupByEmail('gone@dlsu.edu.ph')).toBeNull();
    expect(await provider.lookupByEmail('external@gmail.com')).toBeNull();
  });

  it('fails closed with IdentityUnavailableError on 500, invalid JSON, and timeout', async () => {
    const provider = new CoreV3IdentityProvider({
      baseUrl,
      apiKey: 'lscs_synthetic_test_key_0001',
      timeoutMs: 80,
    });

    mode = 'error500';
    await expect(provider.lookupByEmail('officer@dlsu.edu.ph')).rejects.toBeInstanceOf(IdentityUnavailableError);

    mode = 'badjson';
    await expect(provider.lookupByEmail('officer@dlsu.edu.ph')).rejects.toBeInstanceOf(IdentityUnavailableError);

    mode = 'timeout';
    await expect(provider.lookupByEmail('officer@dlsu.edu.ph')).rejects.toBeInstanceOf(IdentityUnavailableError);
  });

  it('checkHealth passes on Core v3 200 and rejects legacy Core v1 400 JWT error', async () => {
    const provider = new CoreV3IdentityProvider({ baseUrl, apiKey: 'lscs_synthetic_test_key_0001' });
    mode = 'ok';
    expect((await provider.checkHealth()).ok).toBe(true);

    mode = 'v1health';
    const h = await provider.checkHealth();
    expect(h.ok).toBe(false);
    expect(h.reason).toContain('HTTP 400');
  });

  it('resolves teams strictly from explicit CORE_V3_TEAM_MAP (default deny when empty)', async () => {
    mode = 'ok';
    const emptyResolver = createCoreV3TeamResolver({});
    expect(emptyResolver({ committeeId: 'SI', roles: ['launchpad:requester'] })).toEqual([]);

    const provider = new CoreV3IdentityProvider({
      baseUrl,
      apiKey: 'lscs_synthetic_test_key_0001',
      teamResolver: createCoreV3TeamResolver({ 'committee:SI': ['reference-team'] }),
    });
    const principal = await provider.lookupByEmail('officer@dlsu.edu.ph');
    expect(principal?.teams).toEqual(['reference-team']);
  });
});
