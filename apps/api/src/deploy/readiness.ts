import http from 'node:http';
import https from 'node:https';
import type { ReadinessClassification } from '@lscs-launchpad/shared';

export type ReadinessProbeResult = {
  classification: ReadinessClassification;
  targetUrl: string;
  observedServiceId: string | null;
  observedRevision: string | null;
  observedDigest: string | null;
  httpStatus: number | null;
  tlsVerified: boolean;
  detail: string;
};

const TLS_ERROR_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
]);

/**
 * Independent readiness verifier that NEVER trusts generic HTTP 200.
 * Checks TLS validity, rejects redirects & non-JSON/HTML, checks `ready === true`,
 * and verifies exact service identity, revision, and (if provided) immutable digest.
 */
export async function verifyEndpointReadiness(options: {
  targetUrl: string;
  expectedServiceId: string;
  expectedRevision: string;
  expectedDigest?: string | null;
  timeoutMs?: number;
  /** Optional CA PEM ONLY for isolated loopback TLS verification tests. */
  caPem?: string;
}): Promise<ReadinessProbeResult> {
  const url = new URL(options.targetUrl);
  const isHttps = url.protocol === 'https:';
  const timeoutMs = options.timeoutMs ?? 4000;

  return new Promise<ReadinessProbeResult>((resolve) => {
    const transport = isHttps ? https : http;
    const req = transport.request(
      url,
      {
        method: 'GET',
        timeout: timeoutMs,
        headers: { Accept: 'application/json' },
        ...(isHttps
          ? {
              rejectUnauthorized: true,
              ...(options.caPem ? { ca: options.caPem } : {}),
            }
          : {}),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const contentType = String(res.headers['content-type'] ?? '').toLowerCase();
        const chunks: Buffer[] = [];
        let total = 0;

        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total <= 64 * 1024) chunks.push(chunk);
        });

        res.on('end', () => {
          if (status >= 300 && status < 400) {
            return resolve({
              classification: 'not_ready',
              targetUrl: options.targetUrl,
              observedServiceId: null,
              observedRevision: null,
              observedDigest: null,
              httpStatus: status,
              tlsVerified: isHttps,
              detail: `Readiness endpoint redirected (HTTP ${status}); redirects are not treated as healthy.`,
            });
          }

          if (status !== 200) {
            return resolve({
              classification: 'not_ready',
              targetUrl: options.targetUrl,
              observedServiceId: null,
              observedRevision: null,
              observedDigest: null,
              httpStatus: status,
              tlsVerified: isHttps,
              detail: `Readiness endpoint returned HTTP ${status} (expected 200).`,
            });
          }

          if (!contentType.includes('application/json')) {
            return resolve({
              classification: 'wrong_response',
              targetUrl: options.targetUrl,
              observedServiceId: null,
              observedRevision: null,
              observedDigest: null,
              httpStatus: status,
              tlsVerified: isHttps,
              detail: `Expected application/json readiness payload, got "${contentType || 'unknown'}" (guards against default HTML pages).`,
            });
          }

          let body: Record<string, unknown>;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          } catch {
            return resolve({
              classification: 'wrong_response',
              targetUrl: options.targetUrl,
              observedServiceId: null,
              observedRevision: null,
              observedDigest: null,
              httpStatus: status,
              tlsVerified: isHttps,
              detail: 'Readiness endpoint returned invalid JSON.',
            });
          }

          const observedServiceId = typeof body['service'] === 'string' ? body['service'] : null;
          const observedRevision = typeof body['revision'] === 'string' ? body['revision'] : null;
          const observedDigest = typeof body['digest'] === 'string' ? body['digest'] : null;
          const readyFlag = body['ready'] === true;

          if (!readyFlag) {
            return resolve({
              classification: 'not_ready',
              targetUrl: options.targetUrl,
              observedServiceId,
              observedRevision,
              observedDigest,
              httpStatus: status,
              tlsVerified: isHttps,
              detail: 'Service reported ready !== true.',
            });
          }

          const serviceMatch = observedServiceId === options.expectedServiceId;
          const revisionMatch =
            observedRevision === options.expectedRevision ||
            (observedRevision !== null &&
              options.expectedRevision.startsWith(observedRevision) &&
              observedRevision.length >= 7);
          const digestMatch = !options.expectedDigest || observedDigest === options.expectedDigest;

          if (!serviceMatch || !revisionMatch || !digestMatch) {
            return resolve({
              classification: 'wrong_identity_or_revision',
              targetUrl: options.targetUrl,
              observedServiceId,
              observedRevision,
              observedDigest,
              httpStatus: status,
              tlsVerified: isHttps,
              detail: `Identity/revision mismatch: expected service=${options.expectedServiceId}, revision=${options.expectedRevision.slice(0, 12)}${options.expectedDigest ? `, digest=${options.expectedDigest.slice(0, 19)}` : ''}.`,
            });
          }

          return resolve({
            classification: 'verified_ready',
            targetUrl: options.targetUrl,
            observedServiceId,
            observedRevision,
            observedDigest,
            httpStatus: status,
            tlsVerified: isHttps,
            detail: isHttps
              ? 'TLS, JSON readiness, service identity, and expected revision verified.'
              : 'JSON readiness, service identity, and expected revision verified (plain HTTP loopback only).',
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('ETIMEDOUT'));
    });

    req.on('error', (err: NodeJS.ErrnoException) => {
      const code = err.code ?? '';
      if (TLS_ERROR_CODES.has(code) || /certificate|altname|tls/i.test(err.message)) {
        return resolve({
          classification: 'tls_invalid',
          targetUrl: options.targetUrl,
          observedServiceId: null,
          observedRevision: null,
          observedDigest: null,
          httpStatus: null,
          tlsVerified: false,
          detail: `TLS verification failed (${code || err.message}).`,
        });
      }
      return resolve({
        classification: 'unknown',
        targetUrl: options.targetUrl,
        observedServiceId: null,
        observedRevision: null,
        observedDigest: null,
        httpStatus: null,
        tlsVerified: false,
        detail: `Endpoint unreachable or timed out (${code || err.message}).`,
      });
    });

    req.end();
  });
}
