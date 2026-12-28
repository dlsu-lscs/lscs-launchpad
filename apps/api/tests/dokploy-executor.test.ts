import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DokployHttpExecutor } from '../src/deploy/executor.ts';

let mode: 'ok' | 'reject401' | 'http503' | 'timeout' = 'ok';
let lastApiKey: string | undefined;
let lastBody: Record<string, unknown> | null = null;
const deployments: Array<{ deploymentId: string; title: string; description: string; status: string }> = [];
let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    lastApiKey = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'] : undefined;

    if (req.method === 'POST' && req.url === '/api/application.deploy') {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        lastBody = JSON.parse(raw) as Record<string, unknown>;
        if (mode === 'timeout') {
          setTimeout(() => { if (!res.writableEnded) res.end(); }, 400);
          return;
        }
        if (mode === 'reject401') {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: 'Unauthorized' }));
          return;
        }
        if (mode === 'http503') {
          res.writeHead(503);
          res.end('Service Unavailable');
          return;
        }
        const deploymentId = 'dok-dep-001';
        deployments.push({
          deploymentId,
          title: String(lastBody['title'] ?? ''),
          description: String(lastBody['description'] ?? ''),
          status: 'done',
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ deploymentId }));
      });
      return;
    }

    if (req.method === 'GET' && req.url?.startsWith('/api/deployment.all')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(deployments));
      return;
    }

    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Expected TCP port');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('DokployHttpExecutor (loopback mock contract)', () => {
  it('sends x-api-key + correlation marker and reconciles via deployment.all', async () => {
    mode = 'ok';
    const exec = new DokployHttpExecutor({ baseUrl, apiKey: 'dk_test_key', timeoutMs: 200 });
    const res = await exec.dispatch({
      correlationId: 'corr-12345678',
      serviceId: 'reference-api',
      environment: 'development',
      applicationId: 'app-ref-01',
      commitSha: 'a'.repeat(40),
      artifactDigest: null,
    });
    expect(res.outcome).toBe('dispatched');
    expect(res.externalDeploymentId).toBe('dok-dep-001');
    expect(lastApiKey).toBe('dk_test_key');
    expect(String(lastBody?.['title'])).toContain('launchpad:corr-12345678');

    const found = await exec.lookupByCorrelation('app-ref-01', 'corr-12345678');
    expect(found).toEqual({ found: true, externalDeploymentId: 'dok-dep-001', status: 'done' });

    const missing = await exec.lookupByCorrelation('app-ref-01', 'does-not-exist');
    expect(missing).toEqual({ found: false, externalDeploymentId: null, status: null });
  });

  it('classifies 4xx as failed and 503/timeout as unknown_reconcile (never blind retry)', async () => {
    const exec = new DokployHttpExecutor({ baseUrl, apiKey: 'dk_test_key', timeoutMs: 80 });

    mode = 'reject401';
    const r401 = await exec.dispatch({
      correlationId: 'corr-401',
      serviceId: 'reference-api',
      environment: 'development',
      applicationId: 'app-ref-01',
      commitSha: 'a'.repeat(40),
      artifactDigest: null,
    });
    expect(r401.outcome).toBe('failed');
    expect(r401.errorCode).toBe('DOKPLOY_HTTP_401');

    mode = 'http503';
    const r503 = await exec.dispatch({
      correlationId: 'corr-503',
      serviceId: 'reference-api',
      environment: 'development',
      applicationId: 'app-ref-01',
      commitSha: 'a'.repeat(40),
      artifactDigest: null,
    });
    expect(r503.outcome).toBe('unknown_reconcile');

    mode = 'timeout';
    const rTimeout = await exec.dispatch({
      correlationId: 'corr-timeout',
      serviceId: 'reference-api',
      environment: 'development',
      applicationId: 'app-ref-01',
      commitSha: 'a'.repeat(40),
      artifactDigest: null,
    });
    expect(rTimeout.outcome).toBe('unknown_reconcile');
    expect(rTimeout.errorCode).toBe('DOKPLOY_TRANSPORT_UNKNOWN');
  });

  it('rejects insecure non-loopback HTTP URLs and blank API keys', () => {
    expect(() =>
      new DokployHttpExecutor({ baseUrl: 'http://dash.example.dlsu-lscs.org', apiKey: 'dk_test_key' })
    ).toThrow(/HTTPS/i);
    expect(() =>
      new DokployHttpExecutor({ baseUrl: 'https://dash.example.dlsu-lscs.org', apiKey: '   ' })
    ).toThrow(/API key/i);
  });
});
