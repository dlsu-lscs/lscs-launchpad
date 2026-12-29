export type ServiceItem = {
  id: string;
  name: string;
  system: string;
  type: 'service' | 'website' | 'worker';
  lifecycle: 'experimental' | 'production' | 'deprecated' | 'retired';
  ownerTeam: string;
  backupOwnerTeam: string;
  repo: string;
  environment: 'development' | 'staging';
  fqdnPolicy: string;
  readinessPath: string;
  requiredConfigKeys: string[];
  autoDeployDisabled: boolean;
  dataSource: 'synthetic_fixture' | 'database' | 'live_probe';
};

export type IntentStatus =
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'dispatching'
  | 'verified_ready'
  | 'failed'
  | 'unknown_reconcile';

export type PreflightReport = {
  ok: boolean;
  checkedAt: string;
  missingKeys: string[];
  routeCollisionOwner: string | null;
  checks: Array<{ check: string; ok: boolean; detail: string }>;
};

export type DeploymentIntent = {
  id: string;
  serviceId: string;
  environment: 'development' | 'staging';
  repo: string;
  commitSha: string;
  artifactDigest: string | null;
  configSchemaVersion: string;
  summary: string;
  intentSha256: string;
  idempotencyKey: string;
  status: IntentStatus;
  requestedById: string;
  requestedByEmail: string;
  approvedById: string | null;
  approvedByEmail: string | null;
  approvedAt: string | null;
  preflightPassedAt: string | null;
  preflightReport: PreflightReport | null;
  dataSource: 'synthetic_fixture' | 'database' | 'live_probe';
  createdAt: string;
  updatedAt: string;
};

export type DeploymentExecution = {
  id: string;
  intentId: string;
  correlationId: string;
  externalDeploymentId: string | null;
  executorMode: 'fixture' | 'dokploy';
  outcome: 'dispatched' | 'failed' | 'unknown_reconcile';
  errorCode: string | null;
  errorSummary: string | null;
  reconciledAt: string | null;
  reconciliationNote: string | null;
  createdAt: string;
};

export type ReadinessEvidence = {
  id: string;
  intentId: string;
  classification: string;
  targetUrl: string;
  observedServiceId: string | null;
  observedRevision: string | null;
  observedDigest: string | null;
  httpStatus: number | null;
  tlsVerified: boolean;
  detail: string;
  checkedAt: string;
};

export type AuditEvent = {
  id: string;
  intentId: string | null;
  eventType: string;
  actorEmail: string | null;
  requestId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type IntentDetail = {
  intent: DeploymentIntent;
  service?: ServiceItem;
  targetMapped?: boolean;
  executions: DeploymentExecution[];
  readinessChecks: ReadinessEvidence[];
  auditEvents: AuditEvent[];
};

export type ReconcileLookupResult = {
  correlationId: string;
  executorMode: 'fixture' | 'dokploy';
  found: boolean;
  externalDeploymentId: string | null;
  status: string | null;
};

export type SessionPrincipal = {
  id: string;
  email: string;
  fullName: string;
  positionId: string;
  committeeId: string | null;
  divisionId: string | null;
  launchpadRoles: string[];
  teams: string[];
  provider: 'fixture' | 'core-v3';
};

export type SessionState = {
  authenticated: boolean;
  mode: 'fixture' | 'core-v3';
  authEngine: 'better-auth' | 'test-seam';
  googleOAuthConfigured: boolean;
  executorMode?: 'fixture' | 'dokploy' | 'disabled';
  requireArtifactDigest?: boolean;
  readinessOverrideAllowed?: boolean;
  principal: SessionPrincipal | null;
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export const API_BASE = (process.env.NEXT_PUBLIC_API_URL ?? 'http://127.0.0.1:4100').replace(/\/+$/, '');

export async function apiFetch<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; idempotencyKey?: string } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

  const res = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    credentials: 'include',
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: 'no-store',
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }

  if (!res.ok) {
    throw new ApiError(
      res.status,
      typeof json.code === 'string' ? json.code : `HTTP_${res.status}`,
      typeof json.detail === 'string' ? json.detail : `Request failed with HTTP ${res.status}.`,
      typeof json.requestId === 'string' ? json.requestId : undefined
    );
  }
  return json as T;
}

export function getSession(): Promise<SessionState> {
  return apiFetch<SessionState>('/api/v1/auth/session');
}

export async function createFixtureSession(email: string): Promise<SessionState> {
  if (process.env.NEXT_PUBLIC_ENABLE_FIXTURE_AUTH !== 'true') {
    throw new ApiError(403, 'FORBIDDEN', 'Fixture authentication is disabled in this build.');
  }
  return apiFetch<SessionState>('/api/v1/auth/fixture-session', {
    method: 'POST',
    body: { email },
  });
}

export async function startGoogleSignIn(
  callbackURL: string,
  errorCallbackURL?: string
): Promise<{ url?: string }> {
  const res = await fetch(`${API_BASE}/api/auth/sign-in/social`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    credentials: 'include',
    body: JSON.stringify({
      provider: 'google',
      callbackURL,
      ...(errorCallbackURL ? { errorCallbackURL } : {}),
    }),
  });
  const json = (await res.json().catch(() => ({}))) as { url?: string; message?: string };
  if (!res.ok) {
    throw new ApiError(res.status, 'OAUTH_START_FAILED', json.message ?? 'Could not start Google sign-in.');
  }
  return json;
}

export async function logoutSession(): Promise<void> {
  await apiFetch('/api/v1/auth/logout', { method: 'POST' });
}
