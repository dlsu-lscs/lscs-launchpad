import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DokployHttpExecutor } from '../src/deploy/executor.ts';

const VALID_DIGEST = 'sha256:' + 'a'.repeat(64);
const IMAGE_REPO = 'ghcr.io/dlsu-lscs/reference-api';
let mode: 'ok' | 'reject401' | 'http503' | 'timeout' | 'malformed_lookup' = 'ok';
let appOneFixture: Record<string, unknown> = {
  applicationId: 'app-ref-01',
  sourceType: 'docker',
  autoDeploy: false,
  dockerImage: `${IMAGE_REPO}@${VALID_DIGEST}`,
};
let deployCallCount = 0;
let lastApiKey: string | undefined;
let lastBody: Record<string, unknown> | null = null;
const deployments: Array<{ deploymentId: string; title: string; description: string; status: string }> = [];
let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    lastApiKey = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'] : undefined;

    if (req.method === 'GET' && req.url?.startsWith('/api/application.one')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(appOneFixture));
      return;
    }

    if (req.method === 'POST' && req.url === '/api/application.deploy') {
      deployCallCount++;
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
      res.end(JSON.stringify(mode === 'malformed_lookup' ? { unexpected: true } : deployments));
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
  it('verifies application.one digest pin before deploy and reconciles via deployment.all', async () => {
    mode = 'ok';
    deployCallCount = 0;
    appOneFixture = {
      applicationId: 'app-ref-01',
      sourceType: 'docker',
      autoDeploy: false,
      dockerImage: `${IMAGE_REPO}@${VALID_DIGEST}`,
    };
    const exec = new DokployHttpExecutor({ baseUrl, apiKey: 'dk_test_key', timeoutMs: 200 });
    const res = await exec.dispatch({
      correlationId: 'corr-12345678',
      serviceId: 'reference-api',
      environment: 'development',
      applicationId: 'app-ref-01',
      expectedImageRepo: IMAGE_REPO,
      commitSha: 'a'.repeat(40),
      artifactDigest: VALID_DIGEST,
    });
    expect(res.outcome).toBe('dispatched');
    expect(res.externalDeploymentId).toBe('dok-dep-001');
    expect(deployCallCount).toBe(1);
    expect(lastApiKey).toBe('dk_test_key');
    expect(String(lastBody?.['title'])).toContain('launchpad:corr-12345678');

    const found = await exec.lookupByCorrelation('app-ref-01', 'corr-12345678');
    expect(found).toEqual({ found: true, externalDeploymentId: 'dok-dep-001', status: 'done' });

    const missing = await exec.lookupByCorrelation('app-ref-01', 'does-not-exist');
    expect(missing).toEqual({ found: false, externalDeploymentId: null, status: null });
  });

  it('fails closed WITHOUT calling application.deploy when image digest, sourceType, or autoDeploy violates immutability', async () => {
    mode = 'ok';
    const exec = new DokployHttpExecutor({ baseUrl, apiKey: 'dk_test_key', timeoutMs: 200 });
    const baseReq = {
      correlationId: 'corr-guard',
      serviceId: 'reference-api',
      environment: 'development' as const,
      applicationId: 'app-ref-01',
      expectedImageRepo: IMAGE_REPO,
      commitSha: 'a'.repeat(40),
      artifactDigest: VALID_DIGEST,
    };

    deployCallCount = 0;
    expect((await exec.dispatch({ ...baseReq, artifactDigest: null })).errorCode).toBe('DOKPLOY_DIGEST_REQUIRED');
    expect((await exec.dispatch({ ...baseReq, expectedImageRepo: null })).errorCode).toBe('DOKPLOY_IMAGE_REPO_UNMAPPED');

    appOneFixture = { applicationId: 'app-ref-01', sourceType: 'docker', autoDeploy: true, dockerImage: `${IMAGE_REPO}@${VALID_DIGEST}` };
    expect((await exec.dispatch(baseReq)).errorCode).toBe('DOKPLOY_AUTO_DEPLOY_ENABLED');

    appOneFixture = { applicationId: 'app-ref-01', sourceType: 'github', autoDeploy: false, dockerImage: `${IMAGE_REPO}@${VALID_DIGEST}` };
    expect((await exec.dispatch(baseReq)).errorCode).toBe('DOKPLOY_NON_DOCKER_SOURCE');

    appOneFixture = { applicationId: 'app-ref-01', sourceType: 'docker', autoDeploy: false, dockerImage: `${IMAGE_REPO}:latest` };
    expect((await exec.dispatch(baseReq)).errorCode).toBe('DOKPLOY_IMMUTABLE_IMAGE_MISMATCH');

    appOneFixture = { applicationId: 'app-ref-01', sourceType: 'docker', autoDeploy: false, dockerImage: `${IMAGE_REPO}@sha256:${'b'.repeat(64)}` };
    expect((await exec.dispatch(baseReq)).errorCode).toBe('DOKPLOY_IMMUTABLE_IMAGE_MISMATCH');

    expect(deployCallCount).toBe(0);
  });

  it('classifies 4xx as failed and 503/timeout as unknown_reconcile (never blind retry)', async () => {
    appOneFixture = {
      applicationId: 'app-ref-01',
      sourceType: 'docker',
      autoDeploy: false,
      dockerImage: `${IMAGE_REPO}@${VALID_DIGEST}`,
    };
    const exec = new DokployHttpExecutor({ baseUrl, apiKey: 'dk_test_key', timeoutMs: 80 });

    mode = 'reject401';
    const r401 = await exec.dispatch({
      correlationId: 'corr-401',
      serviceId: 'reference-api',
      environment: 'development',
      applicationId: 'app-ref-01',
      expectedImageRepo: IMAGE_REPO,
      commitSha: 'a'.repeat(40),
      artifactDigest: VALID_DIGEST,
    });
    expect(r401.outcome).toBe('failed');
    expect(r401.errorCode).toBe('DOKPLOY_HTTP_401');

    mode = 'http503';
    const r503 = await exec.dispatch({
      correlationId: 'corr-503',
      serviceId: 'reference-api',
      environment: 'development',
      applicationId: 'app-ref-01',
      expectedImageRepo: IMAGE_REPO,
      commitSha: 'a'.repeat(40),
      artifactDigest: VALID_DIGEST,
    });
    expect(r503.outcome).toBe('unknown_reconcile');

    mode = 'timeout';
    const rTimeout = await exec.dispatch({
      correlationId: 'corr-timeout',
      serviceId: 'reference-api',
      environment: 'development',
      applicationId: 'app-ref-01',
      expectedImageRepo: IMAGE_REPO,
      commitSha: 'a'.repeat(40),
      artifactDigest: VALID_DIGEST,
    });
    expect(rTimeout.outcome).toBe('unknown_reconcile');
    expect(rTimeout.errorCode).toBe('DOKPLOY_TRANSPORT_UNKNOWN');
  });

  it('rejects malformed non-array deployment.all responses instead of returning found:false', async () => {
    mode = 'malformed_lookup';
    const exec = new DokployHttpExecutor({ baseUrl, apiKey: 'dk_test_key', timeoutMs: 200 });
    await expect(exec.lookupByCorrelation('app-ref-01', 'corr-12345678')).rejects.toThrow(/malformed/i);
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
