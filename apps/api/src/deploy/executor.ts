import type { DispatchOutcome } from '@lscs-launchpad/shared';

export type DispatchRequest = {
  correlationId: string;
  serviceId: string;
  environment: 'development' | 'staging';
  applicationId: string;
  expectedImageRepo?: string | null;
  commitSha: string;
  artifactDigest: string | null;
  simulateOutcome?: 'ok' | 'timeout' | 'error';
};

export type DispatchResult = {
  outcome: DispatchOutcome;
  externalDeploymentId: string | null;
  errorCode: string | null;
  errorSummary: string | null;
};

export type CorrelationLookupResult = {
  found: boolean;
  externalDeploymentId: string | null;
  status: string | null;
};

/**
 * Trusted executor boundary isolating Launchpad from Dokploy / container runtimes.
 * Implementations MUST return `unknown_reconcile` on timeouts or 5xx network ambiguity —
 * callers MUST never blindly retry an uncertain dispatch.
 */
export interface DeploymentExecutorPort {
  readonly mode: 'fixture' | 'dokploy' | 'disabled';
  dispatch(request: DispatchRequest): Promise<DispatchResult>;
  lookupByCorrelation(applicationId: string, correlationId: string): Promise<CorrelationLookupResult>;
}

/** Fail-closed executor used when automated dispatch is held for security/governance reasons. */
export class DisabledDeploymentExecutor implements DeploymentExecutorPort {
  readonly mode = 'disabled' as const;

  async dispatch(_request: DispatchRequest): Promise<DispatchResult> {
    return {
      outcome: 'failed',
      externalDeploymentId: null,
      errorCode: 'EXECUTOR_DISABLED_SECURITY_HOLD',
      errorSummary: 'Automated deployment dispatch is disabled under the active security hold.',
    };
  }

  async lookupByCorrelation(_applicationId: string, _correlationId: string): Promise<CorrelationLookupResult> {
    throw new Error('Automated deployment dispatch is disabled under the active security hold.');
  }
}

/** Deterministic nonproduction fixture executor for offline validation. */
export class FixtureDeploymentExecutor implements DeploymentExecutorPort {
  readonly mode = 'fixture' as const;
  private readonly records = new Map<string, { externalDeploymentId: string; status: string }>();

  async dispatch(request: DispatchRequest): Promise<DispatchResult> {
    if (request.simulateOutcome === 'timeout') {
      return {
        outcome: 'unknown_reconcile',
        externalDeploymentId: null,
        errorCode: 'EXECUTOR_TIMEOUT',
        errorSummary: 'Simulated dispatch timeout — outcome unknown. Reconcile before retrying.',
      };
    }
    if (request.simulateOutcome === 'error') {
      return {
        outcome: 'failed',
        externalDeploymentId: null,
        errorCode: 'EXECUTOR_REJECTED',
        errorSummary: 'Simulated definitive rejection from target executor.',
      };
    }
    const extId = `sim-dep-${request.correlationId.slice(0, 8)}`;
    this.records.set(`${request.applicationId}:${request.correlationId}`, {
      externalDeploymentId: extId,
      status: 'running',
    });
    return {
      outcome: 'dispatched',
      externalDeploymentId: extId,
      errorCode: null,
      errorSummary: null,
    };
  }

  async lookupByCorrelation(applicationId: string, correlationId: string): Promise<CorrelationLookupResult> {
    const rec = this.records.get(`${applicationId}:${correlationId}`);
    if (!rec) return { found: false, externalDeploymentId: null, status: null };
    return { found: true, externalDeploymentId: rec.externalDeploymentId, status: rec.status };
  }
}

/**
 * Dokploy REST API adapter (tested against controlled loopback mocks until F01 clears live target).
 * IMPORTANT: Dokploy POST /api/application.deploy does NOT accept `dockerImage`, `digest`, or `commitSha`.
 * Therefore dispatch() verifies the target slot via GET /api/application.one BEFORE triggering deploy:
 *  - `autoDeploy` MUST be false (single-writer invariant)
 *  - `sourceType` MUST be "docker" (no mutable Git branch builds)
 *  - `dockerImage` MUST equal `${expectedImageRepo}@${artifactDigest}` verbatim
 * Description metadata carries `launchpad:<correlationId>` ONLY for post-timeout reconciliation lookup.
 * Note: Two external preconditions remain outside Launchpad's process boundary:
 *  1. TOCTOU config race: another Dokploy writer could alter `dockerImage` or `autoDeploy` between
 *     `GET /api/application.one` and `POST /api/application.deploy`. Enforce single-writer access
 *     and restrict Dokploy API-key permissions on the target slot.
 *  2. Build provenance: `repo + commitSha -> artifactDigest` must be attested by CI/registry.
 */
export class DokployHttpExecutor implements DeploymentExecutorPort {
  readonly mode = 'dokploy' as const;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(options: { baseUrl: string; apiKey: string; timeoutMs?: number }) {
    const parsed = new URL(options.baseUrl);
    const isLoopback = ['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname);
    if (parsed.protocol !== 'https:' && !(isLoopback && parsed.protocol === 'http:')) {
      throw new TypeError('Dokploy API URL must use HTTPS outside local loopback tests.');
    }
    if (!options.apiKey.trim()) {
      throw new TypeError('Dokploy API key is required.');
    }
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? 5000;
  }

  private buildEndpoint(apiPath: string): URL {
    const url = new URL(this.baseUrl);
    const prefix = url.pathname.replace(/\/+$/, '');
    url.pathname = `${prefix}${apiPath}`;
    return url;
  }

  async dispatch(request: DispatchRequest): Promise<DispatchResult> {
    if (!request.applicationId.trim()) {
      return {
        outcome: 'failed',
        externalDeploymentId: null,
        errorCode: 'DOKPLOY_TARGET_UNMAPPED',
        errorSummary: 'Missing trusted Dokploy applicationId mapping for service.',
      };
    }
    if (!request.artifactDigest || !/^sha256:[0-9a-f]{64}$/.test(request.artifactDigest)) {
      return {
        outcome: 'failed',
        externalDeploymentId: null,
        errorCode: 'DOKPLOY_DIGEST_REQUIRED',
        errorSummary: 'Immutable OCI sha256 artifact digest is required before Dokploy dispatch.',
      };
    }
    if (!request.expectedImageRepo?.trim()) {
      return {
        outcome: 'failed',
        externalDeploymentId: null,
        errorCode: 'DOKPLOY_IMAGE_REPO_UNMAPPED',
        errorSummary: 'Missing trusted OCI image repository mapping for service.',
      };
    }

    // Fail-closed pre-deploy verification: confirm Dokploy slot itself is pinned to the approved immutable image.
    const expectedImageRef = `${request.expectedImageRepo.trim()}@${request.artifactDigest}`;
    const appUrl = this.buildEndpoint('/api/application.one');
    appUrl.searchParams.set('applicationId', request.applicationId);
    let appRes: Response;
    try {
      appRes = await fetch(appUrl, {
        method: 'GET',
        headers: { 'x-api-key': this.apiKey, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      return {
        outcome: 'failed',
        externalDeploymentId: null,
        errorCode: 'DOKPLOY_PRECHECK_FAILED',
        errorSummary: 'Could not verify Dokploy application configuration before deploy trigger.',
      };
    }
    if (!appRes.ok) {
      return {
        outcome: 'failed',
        externalDeploymentId: null,
        errorCode: `DOKPLOY_PRECHECK_HTTP_${appRes.status}`,
        errorSummary: `Dokploy application.one precheck returned HTTP ${appRes.status}.`,
      };
    }
    let appConfig: Record<string, unknown>;
    try {
      const raw = (await appRes.json()) as unknown;
      if (!raw || typeof raw !== 'object') throw new Error('Expected JSON object');
      appConfig = raw as Record<string, unknown>;
    } catch {
      return {
        outcome: 'failed',
        externalDeploymentId: null,
        errorCode: 'DOKPLOY_PRECHECK_INVALID',
        errorSummary: 'Dokploy application.one returned invalid JSON.',
      };
    }
    if (appConfig['autoDeploy'] !== false) {
      return {
        outcome: 'failed',
        externalDeploymentId: null,
        errorCode: 'DOKPLOY_AUTO_DEPLOY_ENABLED',
        errorSummary: 'Refused dispatch: Dokploy application autoDeploy must be explicitly false (single-writer).',
      };
    }
    if (appConfig['sourceType'] !== 'docker') {
      return {
        outcome: 'failed',
        externalDeploymentId: null,
        errorCode: 'DOKPLOY_NON_DOCKER_SOURCE',
        errorSummary: 'Refused dispatch: Dokploy application sourceType must be "docker" for digest-pinned deploys.',
      };
    }
    if (appConfig['dockerImage'] !== expectedImageRef) {
      return {
        outcome: 'failed',
        externalDeploymentId: null,
        errorCode: 'DOKPLOY_IMMUTABLE_IMAGE_MISMATCH',
        errorSummary: `Refused dispatch: Dokploy slot dockerImage does not match approved immutable reference ${expectedImageRef}.`,
      };
    }

    const marker = `launchpad:${request.correlationId}`;
    let res: Response;
    try {
      res = await fetch(this.buildEndpoint('/api/application.deploy'), {
        method: 'POST',
        headers: {
          'x-api-key': this.apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          applicationId: request.applicationId,
          title: marker,
          description: `${marker} service=${request.serviceId} env=${request.environment} sha=${request.commitSha} digest=${request.artifactDigest}`,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      // Timeout / abort / reset: execution may or may not have been accepted by Dokploy.
      return {
        outcome: 'unknown_reconcile',
        externalDeploymentId: null,
        errorCode: 'DOKPLOY_TRANSPORT_UNKNOWN',
        errorSummary: 'Dokploy deploy call timed out or failed at transport layer. Reconcile before retrying.',
      };
    }

    if (res.ok) {
      let extId: string | null = null;
      try {
        const body = (await res.json()) as { deploymentId?: string; id?: string };
        extId = typeof body?.deploymentId === 'string'
          ? body.deploymentId
          : typeof body?.id === 'string'
            ? body.id
            : null;
      } catch {
        // Dokploy may return empty 200 body on queued deploy trigger.
      }
      return { outcome: 'dispatched', externalDeploymentId: extId, errorCode: null, errorSummary: null };
    }

    if (res.status === 502 || res.status === 503 || res.status === 504 || res.status === 500) {
      return {
        outcome: 'unknown_reconcile',
        externalDeploymentId: null,
        errorCode: `DOKPLOY_HTTP_${res.status}`,
        errorSummary: `Dokploy returned ambiguous HTTP ${res.status}. Reconcile deployment history before retrying.`,
      };
    }

    return {
      outcome: 'failed',
      externalDeploymentId: null,
      errorCode: `DOKPLOY_HTTP_${res.status}`,
      errorSummary: `Dokploy rejected deploy trigger with HTTP ${res.status}.`,
    };
  }

  async lookupByCorrelation(applicationId: string, correlationId: string): Promise<CorrelationLookupResult> {
    const marker = `launchpad:${correlationId}`;
    const url = this.buildEndpoint('/api/deployment.all');
    url.searchParams.set('applicationId', applicationId);

    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'x-api-key': this.apiKey,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!res.ok) {
      throw new Error(`Dokploy deployment lookup failed with HTTP ${res.status}.`);
    }

    const list = (await res.json()) as unknown;
    if (!Array.isArray(list)) {
      throw new Error('Dokploy deployment lookup returned malformed non-array payload.');
    }

    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const item = entry as {
        deploymentId?: unknown;
        id?: unknown;
        title?: unknown;
        description?: unknown;
        status?: unknown;
      };
      const title = typeof item.title === 'string' ? item.title : '';
      const desc = typeof item.description === 'string' ? item.description : '';
      if (title.includes(marker) || desc.includes(marker)) {
        const extId =
          typeof item.deploymentId === 'string'
            ? item.deploymentId
            : typeof item.id === 'string'
              ? item.id
              : null;
        return {
          found: true,
          externalDeploymentId: extId,
          status: typeof item.status === 'string' ? item.status : null,
        };
      }
    }

    return { found: false, externalDeploymentId: null, status: null };
  }
}
