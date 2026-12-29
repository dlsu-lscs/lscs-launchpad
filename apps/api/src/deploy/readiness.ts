import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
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

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

const TLS_ERROR_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
]);

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a = 0, b = 0, c = 0] = parts;
  return (
    a === 0 || // unspecified
    a === 10 || // RFC 1918
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local / cloud metadata
    (a === 172 && b >= 16 && b <= 31) || // RFC 1918
    (a === 192 && b === 0 && (c === 0 || c === 2)) || // IETF / TEST-NET-1
    (a === 192 && b === 168) || // RFC 1918
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2
    (a === 203 && b === 0 && c === 113) || // TEST-NET-3
    a >= 224 // multicast & reserved
  );
}

function isBlockedIp(rawIp: string): boolean {
  const ip = rawIp.toLowerCase();
  const kind = net.isIP(ip);
  if (kind === 4) return isBlockedIpv4(ip);
  if (kind !== 6) return true;
  if (ip === '::' || ip === '::1') return true;
  // IPv4-mapped IPv6 (dotted or hex form)
  const v4MappedDotted = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4MappedDotted?.[1]) return isBlockedIpv4(v4MappedDotted[1]);
  const v4MappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (v4MappedHex?.[1] && v4MappedHex?.[2]) {
    const hi = parseInt(v4MappedHex[1], 16);
    const lo = parseInt(v4MappedHex[2], 16);
    return isBlockedIpv4(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
  }
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // unique-local
  if (/^fe[89ab]/.test(ip)) return true; // link-local
  if (ip.startsWith('ff')) return true; // multicast
  if (ip.startsWith('2001:db8:')) return true; // documentation
  if (ip.startsWith('64:ff9b:') || ip.startsWith('2002:') || ip.startsWith('100::')) return true; // NAT64 / 6to4 / discard
  return false;
}

/**
 * Independent readiness verifier that NEVER trusts generic HTTP 200.
 * Enforces HTTPS + SSRF IP blocking (with DNS-rebinding IP pinning) outside explicit loopback tests,
 * checks TLS validity, rejects redirects & non-JSON/HTML, checks `ready === true`,
 * and verifies exact service identity, revision, and (if provided) immutable digest.
 */
export async function verifyEndpointReadiness(options: {
  targetUrl: string;
  expectedServiceId: string;
  expectedRevision: string;
  expectedDigest?: string | null;
  timeoutMs?: number;
  /** Permit literal loopback HTTP/HTTPS ONLY for isolated nonprod/test probes. */
  allowLoopbackHttp?: boolean;
  /** Optional CA PEM ONLY for isolated loopback TLS verification tests. */
  caPem?: string;
}): Promise<ReadinessProbeResult> {
  let url: URL;
  try {
    url = new URL(options.targetUrl);
  } catch {
    return {
      classification: 'wrong_response',
      targetUrl: options.targetUrl,
      observedServiceId: null,
      observedRevision: null,
      observedDigest: null,
      httpStatus: null,
      tlsVerified: false,
      detail: 'Invalid readiness target URL.',
    };
  }

  if (url.username || url.password) {
    return {
      classification: 'wrong_response',
      targetUrl: options.targetUrl,
      observedServiceId: null,
      observedRevision: null,
      observedDigest: null,
      httpStatus: null,
      tlsVerified: false,
      detail: 'Readiness URL must not contain embedded credentials.',
    };
  }

  const isHttps = url.protocol === 'https:';
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isLoopbackLiteral = LOOPBACK_HOSTS.has(hostname);
  const allowLoopback = Boolean(options.allowLoopbackHttp || options.caPem) && isLoopbackLiteral;

  if (!isHttps && !(url.protocol === 'http:' && allowLoopback)) {
    return {
      classification: 'tls_invalid',
      targetUrl: options.targetUrl,
      observedServiceId: null,
      observedRevision: null,
      observedDigest: null,
      httpStatus: null,
      tlsVerified: false,
      detail: 'Readiness verification requires HTTPS outside explicit loopback tests.',
    };
  }

  let pinnedAddress: { address: string; family: 4 | 6 } | null = null;
  if (!allowLoopback) {
    if (net.isIP(hostname) !== 0) {
      if (isBlockedIp(hostname)) {
        return {
          classification: 'wrong_response',
          targetUrl: options.targetUrl,
          observedServiceId: null,
          observedRevision: null,
          observedDigest: null,
          httpStatus: null,
          tlsVerified: false,
          detail: 'Readiness target IP is private, loopback, link-local, or reserved (SSRF blocked).',
        };
      }
      pinnedAddress = { address: hostname, family: net.isIP(hostname) === 6 ? 6 : 4 };
    } else {
      try {
        const records = await dnsLookup(hostname, { all: true, verbatim: true });
        if (records.length === 0) {
          return {
            classification: 'unknown',
            targetUrl: options.targetUrl,
            observedServiceId: null,
            observedRevision: null,
            observedDigest: null,
            httpStatus: null,
            tlsVerified: false,
            detail: `DNS lookup returned no addresses for ${hostname}.`,
          };
        }
        for (const rec of records) {
          if (isBlockedIp(rec.address)) {
            return {
              classification: 'wrong_response',
              targetUrl: options.targetUrl,
              observedServiceId: null,
              observedRevision: null,
              observedDigest: null,
              httpStatus: null,
              tlsVerified: false,
              detail: `Readiness host "${hostname}" resolved to a private or reserved IP (SSRF blocked).`,
            };
          }
        }
        const first = records[0]!;
        pinnedAddress = { address: first.address, family: first.family === 6 ? 6 : 4 };
      } catch (err) {
        const code = err && typeof err === 'object' && 'code' in err ? String((err as NodeJS.ErrnoException).code) : 'DNS_ERROR';
        return {
          classification: 'unknown',
          targetUrl: options.targetUrl,
          observedServiceId: null,
          observedRevision: null,
          observedDigest: null,
          httpStatus: null,
          tlsVerified: false,
          detail: `DNS resolution failed for ${hostname} (${code}).`,
        };
      }
    }
  }

  const timeoutMs = options.timeoutMs ?? 4000;

  return new Promise<ReadinessProbeResult>((resolve) => {
    const transport = isHttps ? https : http;
    const req = transport.request(
      url,
      {
        method: 'GET',
        timeout: timeoutMs,
        headers: { Accept: 'application/json' },
        ...(pinnedAddress
          ? {
              autoSelectFamily: false,
              lookup: (_host, opts, cb) => {
                if (opts && opts.all) {
                  cb(null, [{ address: pinnedAddress.address, family: pinnedAddress.family }]);
                } else {
                  cb(null, pinnedAddress.address, pinnedAddress.family);
                }
              },
            }
          : {}),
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
