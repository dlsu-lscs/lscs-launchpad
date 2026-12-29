import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyEndpointReadiness } from '../src/deploy/readiness.ts';

function findOpenssl(): string {
  const candidates = [
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
  ];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['version'], { stdio: 'ignore' });
      return bin;
    } catch {}
  }
  throw new Error('openssl binary not found for loopback TLS readiness test.');
}

const COMMIT = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
const DIGEST = 'sha256:' + 'c'.repeat(64);

let tmpDir: string;
let caPem: string;
let server: https.Server;
let port: number;
let mode: 'ready' | 'wrong_service' | 'wrong_rev' | 'html200' | 'not_ready_flag' | 'status503' | 'redirect' = 'ready';

beforeAll(async () => {
  const openssl = findOpenssl();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-ready-tls-'));
  const keyPath = path.join(tmpDir, 'key.pem');
  const certPath = path.join(tmpDir, 'cert.pem');
  const cfgPath = path.join(tmpDir, 'openssl.cnf');

  fs.writeFileSync(
    cfgPath,
    [
      '[req]',
      'distinguished_name = dn',
      'x509_extensions = v3',
      'prompt = no',
      '[dn]',
      'CN = localhost',
      '[v3]',
      'subjectAltName = DNS:localhost,IP:127.0.0.1',
    ].join('\n'),
    'utf8'
  );

  execFileSync(openssl, [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', keyPath, '-out', certPath, '-days', '2',
    '-config', cfgPath,
  ], { stdio: 'ignore' });

  caPem = fs.readFileSync(certPath, 'utf8');
  server = https.createServer(
    { key: fs.readFileSync(keyPath), cert: caPem },
    (_req, res) => {
      if (mode === 'redirect') {
        res.writeHead(302, { Location: '/other' });
        res.end();
        return;
      }
      if (mode === 'status503') {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ready: false }));
        return;
      }
      if (mode === 'html200') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html><body>Welcome to nginx</body></html>');
        return;
      }
      if (mode === 'not_ready_flag') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ service: 'reference-api', revision: COMMIT, digest: DIGEST, ready: false }));
        return;
      }
      if (mode === 'wrong_service') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ service: 'some-other-app', revision: COMMIT, digest: DIGEST, ready: true }));
        return;
      }
      if (mode === 'wrong_rev') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ service: 'reference-api', revision: 'deadbeef', digest: DIGEST, ready: true }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ service: 'reference-api', revision: COMMIT, digest: DIGEST, ready: true }));
    }
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Expected TCP port');
  port = addr.port;
});

afterAll(async () => {
  server?.closeAllConnections?.();
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('verifyEndpointReadiness (loopback HTTPS)', () => {
  it('returns verified_ready only when TLS, JSON, ready flag, service id, revision, and digest match', async () => {
    mode = 'ready';
    const r = await verifyEndpointReadiness({
      targetUrl: `https://127.0.0.1:${port}/readyz`,
      expectedServiceId: 'reference-api',
      expectedRevision: COMMIT,
      expectedDigest: DIGEST,
      caPem,
    });
    expect(r.classification).toBe('verified_ready');
    expect(r.tlsVerified).toBe(true);
    expect(r.httpStatus).toBe(200);
  });

  it('rejects wrong service identity and wrong revision', async () => {
    mode = 'wrong_service';
    expect((await verifyEndpointReadiness({
      targetUrl: `https://127.0.0.1:${port}/readyz`,
      expectedServiceId: 'reference-api',
      expectedRevision: COMMIT,
      caPem,
    })).classification).toBe('wrong_identity_or_revision');

    mode = 'wrong_rev';
    expect((await verifyEndpointReadiness({
      targetUrl: `https://127.0.0.1:${port}/readyz`,
      expectedServiceId: 'reference-api',
      expectedRevision: COMMIT,
      caPem,
    })).classification).toBe('wrong_identity_or_revision');
  });

  it('rejects generic HTML 200, ready:false, 503, and redirects', async () => {
    mode = 'html200';
    expect((await verifyEndpointReadiness({
      targetUrl: `https://127.0.0.1:${port}/readyz`,
      expectedServiceId: 'reference-api',
      expectedRevision: COMMIT,
      caPem,
    })).classification).toBe('wrong_response');

    for (const m of ['not_ready_flag', 'status503', 'redirect'] as const) {
      mode = m;
      expect((await verifyEndpointReadiness({
        targetUrl: `https://127.0.0.1:${port}/readyz`,
        expectedServiceId: 'reference-api',
        expectedRevision: COMMIT,
        caPem,
      })).classification).toBe('not_ready');
    }
  });

  it('classifies untrusted TLS certificate as tls_invalid and closed port as unknown', async () => {
    mode = 'ready';
    const untrusted = await verifyEndpointReadiness({
      targetUrl: `https://127.0.0.1:${port}/readyz`,
      expectedServiceId: 'reference-api',
      expectedRevision: COMMIT,
      allowLoopbackHttp: true,
      // No caPem => system trust rejects self-signed cert
    });
    expect(untrusted.classification).toBe('tls_invalid');
    expect(untrusted.tlsVerified).toBe(false);

    const closed = await verifyEndpointReadiness({
      targetUrl: 'https://127.0.0.1:1/readyz',
      expectedServiceId: 'reference-api',
      expectedRevision: COMMIT,
      allowLoopbackHttp: true,
      timeoutMs: 300,
    });
    expect(closed.classification).toBe('unknown');
  });

  it('blocks SSRF targets, non-HTTPS schemes, and embedded credentials when loopback override is off', async () => {
    const blockedUrls = [
      'http://169.254.169.254/latest/meta-data/',
      'https://169.254.169.254/readyz',
      'https://127.0.0.1/readyz',
      'https://10.0.0.1/readyz',
      'https://192.168.1.10/readyz',
      'https://[::1]/readyz',
      'https://[::ffff:127.0.0.1]/readyz',
      'https://[64:ff9b::127.0.0.1]/readyz',
      'https://[2002:7f00:0001::]/readyz',
      'https://user:pass@example.com/readyz',
      'http://example.com/readyz',
    ];
    for (const targetUrl of blockedUrls) {
      const res = await verifyEndpointReadiness({
        targetUrl,
        expectedServiceId: 'reference-api',
        expectedRevision: COMMIT,
        timeoutMs: 200,
      });
      expect(res.classification).not.toBe('verified_ready');
      expect(res.tlsVerified).toBe(false);
    }
  });
});
