import http from 'node:http';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;

/**
 * Loads build-time immutable identity baked into /app/build-info.json.
 * Runtime environment variables MUST NOT override the baked commit revision.
 */
export function loadBuildInfo(fileUrl = new URL('./build-info.json', import.meta.url)) {
  try {
    const raw = JSON.parse(readFileSync(fileUrl, 'utf8'));
    return {
      service: typeof raw.service === 'string' && raw.service.trim() ? raw.service.trim() : 'reference-api-dev',
      revision: typeof raw.revision === 'string' && raw.revision.trim() ? raw.revision.trim() : 'unknown',
      builtAt: typeof raw.builtAt === 'string' && raw.builtAt.trim() ? raw.builtAt.trim() : null,
    };
  } catch {
    return { service: 'reference-api-dev', revision: 'unknown', builtAt: null };
  }
}

export function createReferenceServer({
  buildInfo = loadBuildInfo(),
  serviceId = process.env.SERVICE_ID?.trim() || buildInfo.service,
  environment = process.env.APP_ENV?.trim() || 'development',
  artifactDigest = process.env.ARTIFACT_DIGEST?.trim() || null,
} = {}) {
  const validDigest = artifactDigest && DIGEST_RE.test(artifactDigest) ? artifactDigest : null;
  let ready = true;

  const sendJson = (res, statusCode, payload) => {
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(body);
  };

  const server = http.createServer((req, res) => {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      return sendJson(res, 405, { error: 'method_not_allowed' });
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const base = {
      service: serviceId,
      environment,
      revision: buildInfo.revision,
      ...(validDigest ? { digest: validDigest } : {}),
    };

    if (url.pathname === '/healthz' || url.pathname === '/health/live') {
      return sendJson(res, 200, { ok: true, ...base });
    }

    if (url.pathname === '/readyz' || url.pathname === '/health/ready') {
      return sendJson(res, ready ? 200 : 503, { ready, ...base });
    }

    if (url.pathname === '/') {
      return sendJson(res, 200, {
        ...base,
        builtAt: buildInfo.builtAt,
        endpoints: ['/healthz', '/readyz'],
      });
    }

    return sendJson(res, 404, { error: 'not_found' });
  });

  return {
    server,
    setReady(next) {
      ready = Boolean(next);
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number.parseInt(process.env.PORT ?? '8080', 10);
  const host = process.env.HOST?.trim() || '0.0.0.0';
  const { server, setReady } = createReferenceServer();

  const shutdown = () => {
    setReady(false);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  server.listen(port, host, () => {
    console.log(`reference-api listening on http://${host}:${port}`);
  });
}
