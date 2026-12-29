import assert from 'node:assert/strict';
import test from 'node:test';
import { createReferenceServer } from './server.mjs';

async function withServer(options, fn) {
  const instance = createReferenceServer(options);
  await new Promise((resolve) => instance.server.listen(0, '127.0.0.1', resolve));
  const address = instance.server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await fn(baseUrl, instance);
  } finally {
    await new Promise((resolve) => instance.server.close(resolve));
  }
}

test('serves Launchpad-compatible /readyz JSON with immutable revision and headers', async () => {
  const revision = '100ebb66722509f7844beba47440776034707c91';
  const digest = 'sha256:' + 'a'.repeat(64);
  await withServer(
    {
      buildInfo: { service: 'reference-api-dev', revision, builtAt: '2026-12-29T15:50:00Z' },
      environment: 'development',
      artifactDigest: digest,
    },
    async (baseUrl, instance) => {
      const res = await fetch(`${baseUrl}/readyz`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /^application\/json/);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      const body = await res.json();
      assert.deepEqual(body, {
        ready: true,
        service: 'reference-api-dev',
        environment: 'development',
        revision,
        digest,
      });

      instance.setReady(false);
      const draining = await fetch(`${baseUrl}/readyz`);
      assert.equal(draining.status, 503);
      assert.equal((await draining.json()).ready, false);

      const live = await fetch(`${baseUrl}/healthz`);
      assert.equal(live.status, 200);
      assert.equal((await live.json()).ok, true);
    }
  );
});

test('omits malformed ARTIFACT_DIGEST and rejects unsupported routes/methods', async () => {
  await withServer(
    {
      buildInfo: { service: 'reference-api-dev', revision: 'b'.repeat(40), builtAt: null },
      artifactDigest: 'not-a-digest',
    },
    async (baseUrl) => {
      const ready = await (await fetch(`${baseUrl}/readyz`)).json();
      assert.equal('digest' in ready, false);

      const notFound = await fetch(`${baseUrl}/missing`);
      assert.equal(notFound.status, 404);

      const notAllowed = await fetch(`${baseUrl}/readyz`, { method: 'POST' });
      assert.equal(notAllowed.status, 405);
    }
  );
});

test('runtime env cannot spoof baked revision when loadBuildInfo is used', async () => {
  const prev = process.env.BUILD_REVISION;
  process.env.BUILD_REVISION = 'f'.repeat(40);
  try {
    await withServer(
      {
        buildInfo: { service: 'reference-api-dev', revision: 'c'.repeat(40), builtAt: null },
      },
      async (baseUrl) => {
        const body = await (await fetch(`${baseUrl}/readyz`)).json();
        assert.equal(body.revision, 'c'.repeat(40));
      }
    );
  } finally {
    if (prev === undefined) delete process.env.BUILD_REVISION;
    else process.env.BUILD_REVISION = prev;
  }
});
