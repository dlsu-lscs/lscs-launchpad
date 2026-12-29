import { randomUUID } from 'node:crypto';
import { toNodeHandler } from 'better-auth/node';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Logger } from 'pino';
import {
  ApproveIntentInputSchema,
  CreateIntentInputSchema,
  DispatchInputSchema,
  PreflightInputSchema,
  ReconcileInputSchema,
  VerifyReadinessInputSchema,
  computeIntentSha256,
} from '@lscs-launchpad/shared';
import type { IdentityPrincipal } from '@lscs-launchpad/shared';
import type { AppConfig } from './config.ts';
import type { LaunchpadRepository } from './db/repository.ts';
import { IdentityUnavailableError } from './identity/port.ts';
import type { IdentityPort } from './identity/port.ts';
import type { DeploymentExecutorPort } from './deploy/executor.ts';
import { FixtureDeploymentExecutor } from './deploy/executor.ts';
import { runPreflight } from './deploy/preflight.ts';
import { verifyEndpointReadiness } from './deploy/readiness.ts';
import type { ReadinessProbeResult } from './deploy/readiness.ts';
import {
  assertCanApproveIntent,
  assertCanCreateIntent,
  assertCanDispatchOrReconcile,
  assertCanReadTeamResource,
  assertLaunchpadAccess,
  canReadTeamResource,
} from './auth/authorize.ts';
import {
  formatSessionClearCookie,
  formatSessionSetCookie,
  getSessionEmail,
  revokeSession,
} from './auth/better-auth.ts';
import type { LaunchpadAuth } from './auth/better-auth.ts';
import { AppError, sendProblem } from './http/errors.ts';

type Locals = {
  requestId: string;
  actor?: IdentityPrincipal;
};

export type FixtureSessionCreator = (email: string) => Promise<{
  principal: IdentityPrincipal;
  signedCookieValue: string;
}>;

export type AppDependencies = {
  config: AppConfig;
  logger: Logger;
  identity: IdentityPort;
  repository: LaunchpadRepository;
  /** Canonical Better Auth instance backed by PostgreSQL. */
  auth?: LaunchpadAuth;
  /** Controlled nonproduction fixture session helper (forbidden in production/core-v3). */
  createFixtureSession?: FixtureSessionCreator;
  executor?: DeploymentExecutorPort;
  readinessProbe?: (options: {
    targetUrl: string;
    expectedServiceId: string;
    expectedRevision: string;
    expectedDigest?: string | null;
    allowLoopbackHttp?: boolean;
  }) => Promise<ReadinessProbeResult>;
  checkDbReady: () => Promise<boolean>;
};

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function getRequestId(res: Response): string {
  return (res.locals as Locals).requestId || 'unknown';
}

function getActor(res: Response): IdentityPrincipal {
  const actor = (res.locals as Locals).actor;
  if (!actor) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.');
  return actor;
}

export function createApp(deps: AppDependencies) {
  const app = express();
  const executor = deps.executor ?? new FixtureDeploymentExecutor();
  // Single-instance constraint: this Set only guards outbound dispatches inside the current API process.
  // Multi-instance safety relies on PostgreSQL's DISPATCH_RECOVERY_GRACE_MS lease window and optimistic SQL guards;
  // do not scale Launchpad API horizontally without keeping graceMs > max outbound dispatch + DB completion time.
  const activeDispatches = new Set<string>();
  const ACTIVE_OR_DONE_STATUSES = new Set(['queued', 'pending', 'running', 'done', 'success']);
  const TERMINAL_FAILED_STATUSES = new Set(['failed', 'error', 'cancelled', 'canceled']);
  const readinessProbe =
    deps.readinessProbe ??
    ((opts) =>
      verifyEndpointReadiness({
        targetUrl: opts.targetUrl,
        expectedServiceId: opts.expectedServiceId,
        expectedRevision: opts.expectedRevision,
        expectedDigest: opts.expectedDigest ?? null,
        allowLoopbackHttp: opts.allowLoopbackHttp ?? false,
      }));

  const isReadinessOverrideAllowed = () =>
    deps.config.nodeEnv !== 'production' && executor.mode === 'fixture';

  const resolveExecutorApplicationId = (serviceId: string): string => {
    if (executor.mode === 'dokploy') {
      const mapped = deps.config.dokployAppMap[serviceId];
      if (!mapped) {
        throw new AppError(
          503,
          'EXECUTOR_TARGET_UNMAPPED',
          `Service "${serviceId}" has no trusted Dokploy applicationId mapping in DOKPLOY_SERVICE_APP_MAP.`
        );
      }
      return mapped;
    }
    return serviceId;
  };

  const isSecureCookieRequest = (req: Request): boolean =>
    deps.config.nodeEnv === 'production' ||
    req.secure ||
    String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim() === 'https';

  // Isolated unit-test seam ONLY when Better Auth is not mounted AND NODE_ENV=test AND fixture mode.
  const isUnitTestHeaderSeamAllowed = () =>
    !deps.auth &&
    deps.config.nodeEnv === 'test' &&
    deps.config.identityProvider === 'fixture' &&
    deps.identity.mode === 'fixture';

  const isFixtureSessionEndpointAllowed = () =>
    Boolean(deps.createFixtureSession) &&
    deps.config.nodeEnv !== 'production' &&
    deps.config.identityProvider === 'fixture' &&
    deps.identity.mode === 'fixture';

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Request correlation ID, security headers & structured logging.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const incomingId = req.headers['x-request-id'];
    const requestId =
      typeof incomingId === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(incomingId)
        ? incomingId
        : randomUUID();
    (res.locals as Locals).requestId = requestId;
    res.setHeader('x-request-id', requestId);
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'no-store');

    const startedAt = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      deps.logger.info(
        {
          requestId,
          method: req.method,
          path: req.path,
          statusCode: res.statusCode,
          durationMs: Math.round(durationMs * 100) / 100,
          req: { headers: req.headers },
        },
        'http_request'
      );
    });
    next();
  });

  // Strict single-origin CORS allowlist (zero wildcards) for /api/auth and /api/v1.
  const allowHeaders = isUnitTestHeaderSeamAllowed()
    ? 'Content-Type, Idempotency-Key, x-request-id, x-launchpad-test-email'
    : 'Content-Type, Idempotency-Key, x-request-id';

  const applyCors = (req: Request, res: Response, next: NextFunction) => {
    if (deps.config.allowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', deps.config.allowedOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', allowHeaders);
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  };

  app.use('/api/auth', applyCors);
  app.use('/api/v1', applyCors);

  // Mount Better Auth handler BEFORE express.json() so raw request bodies reach Better Auth.
  if (deps.auth) {
    app.all('/api/auth/*splat', toNodeHandler(deps.auth));
  }

  app.use(express.json({ limit: '64kb' }));

  // Liveness & Readiness endpoints (outside auth & rate limiter).
  app.get('/api/v1/health/live', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'live' });
  });

  app.get('/api/v1/health/ready', async (_req: Request, res: Response) => {
    const [dbReady, idHealth] = await Promise.all([
      deps.checkDbReady(),
      deps.identity.checkHealth(),
    ]);

    const ok = dbReady && idHealth.ok;
    res.status(ok ? 200 : 503).json({
      status: ok ? 'ready' : 'not_ready',
      checks: {
        database: { ok: dbReady },
        identity: idHealth,
        auth: {
          engine: deps.auth ? 'better-auth' : 'test-seam',
          googleOAuthConfigured: Boolean(deps.config.googleClientId && deps.config.googleClientSecret),
        },
        executor: {
          mode: executor.mode,
          mappedServicesCount: Object.keys(deps.config.dokployAppMap).length,
          requireArtifactDigest: deps.config.requireArtifactDigest,
        },
      },
    });
  });

  // Rate limit all /api/v1/* endpoints.
  app.use(
    '/api/v1',
    rateLimit({
      windowMs: deps.config.rateLimitWindowMs,
      limit: deps.config.rateLimitMax,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req: Request, res: Response) => {
        sendProblem(res, getRequestId(res), 429, 'RATE_LIMITED', 'Too many requests. Please try again later.');
      },
    })
  );

  // Strict Origin CSRF protection on unsafe methods (rejects missing Origin too when ALLOWED_ORIGIN is set).
  app.use('/api/v1', (req: Request, res: Response, next: NextFunction) => {
    if (SAFE_METHODS.has(req.method)) return next();
    if (!deps.config.allowedOrigin) return next();

    const originHeader = req.headers.origin;
    if (typeof originHeader !== 'string' || originHeader !== deps.config.allowedOrigin) {
      return sendProblem(
        res,
        getRequestId(res),
        403,
        'CSRF_ORIGIN_DENIED',
        'Request Origin header is missing or does not match the allowed origin.'
      );
    }
    return next();
  });

  const resolveEmailFromRequest = async (req: Request): Promise<string | null> => {
    if (deps.auth) {
      // Better Auth persistent PostgreSQL session — test headers are NEVER accepted.
      return getSessionEmail(deps.auth, req.headers);
    }
    if (isUnitTestHeaderSeamAllowed()) {
      const headerVal = req.headers['x-launchpad-test-email'];
      if (typeof headerVal === 'string' && headerVal.trim()) {
        return headerVal.trim().toLowerCase();
      }
    }
    return null;
  };

  // Default-deny actor resolution middleware.
  const requireActor = (options: { fresh?: boolean } = {}) => {
    return async (req: Request, res: Response, next: NextFunction) => {
      try {
        const email = await resolveEmailFromRequest(req);
        if (!email) {
          throw new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.');
        }

        const principal = await deps.identity.lookupByEmail(email, { fresh: options.fresh });
        if (!principal) {
          throw new AppError(403, 'FORBIDDEN', 'Account is absent, inactive, or ineligible in the identity provider.');
        }
        (res.locals as Locals).actor = principal;
        return next();
      } catch (err) {
        return next(err);
      }
    };
  };

  // Session inspection (always returns 200 with explicit authenticated boolean & engine metadata).
  app.get('/api/v1/auth/session', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const googleOAuthConfigured = Boolean(deps.config.googleClientId && deps.config.googleClientSecret);
      const authEngine = deps.auth ? 'better-auth' : 'test-seam';
      const runtimeCaps = {
        executorMode: executor.mode,
        requireArtifactDigest: deps.config.requireArtifactDigest,
        readinessOverrideAllowed: isReadinessOverrideAllowed(),
      };
      const email = await resolveEmailFromRequest(req);
      if (!email) {
        res.status(200).json({
          authenticated: false,
          mode: deps.identity.mode,
          authEngine,
          googleOAuthConfigured,
          ...runtimeCaps,
          principal: null,
        });
        return;
      }
      const principal = await deps.identity.lookupByEmail(email, { fresh: false });
      let authorized = false;
      if (principal) {
        try {
          assertLaunchpadAccess(principal);
          authorized = true;
        } catch {
          authorized = false;
        }
      }
      if (!principal || !authorized) {
        res.status(200).json({
          authenticated: false,
          mode: deps.identity.mode,
          authEngine,
          googleOAuthConfigured,
          ...runtimeCaps,
          principal: null,
        });
        return;
      }
      res.status(200).json({
        authenticated: true,
        mode: deps.identity.mode,
        authEngine,
        googleOAuthConfigured,
        ...runtimeCaps,
        principal,
      });
    } catch (err) {
      next(err);
    }
  });

  // Nonproduction synthetic fixture session backed by Better Auth PostgreSQL tables.
  // Strictly forbidden in production or core-v3 mode.
  app.post('/api/v1/auth/fixture-session', async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!isFixtureSessionEndpointAllowed()) {
        throw new AppError(403, 'FORBIDDEN', 'Fixture sessions are disabled outside nonproduction fixture mode.');
      }
      const rawEmail =
        req.body && typeof req.body === 'object' && 'email' in req.body
          ? (req.body as { email?: unknown }).email
          : undefined;
      if (typeof rawEmail !== 'string' || !rawEmail.trim().toLowerCase().endsWith('@dlsu.edu.ph')) {
        throw new AppError(422, 'VALIDATION_ERROR', 'A valid @dlsu.edu.ph synthetic email is required.');
      }

      const { principal, signedCookieValue } = await deps.createFixtureSession!(rawEmail.trim().toLowerCase());
      res.setHeader(
        'Set-Cookie',
        formatSessionSetCookie(signedCookieValue, {
          maxAgeSeconds: deps.config.sessionTtlSeconds,
          secure: isSecureCookieRequest(req),
        })
      );
      res.status(200).json({
        authenticated: true,
        mode: deps.identity.mode,
        authEngine: deps.auth ? 'better-auth' : 'test-seam',
        principal,
      });
    } catch (err) {
      next(err);
    }
  });

  // Server-side logout: deletes PostgreSQL Better Auth session row and clears cookie.
  app.post('/api/v1/auth/logout', async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (deps.auth) {
        try {
          await revokeSession(deps.auth, req.headers);
        } catch {
          // Proceed with clearing the cookie even if no active session row exists.
        }
      }
      res.setHeader('Set-Cookie', formatSessionClearCookie({ secure: isSecureCookieRequest(req) }));
      res.status(200).json({ ok: true, signedOut: true });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/me', requireActor({ fresh: false }), (_req: Request, res: Response) => {
    const actor = getActor(res);
    res.status(200).json({ principal: actor });
  });

  app.get('/api/v1/services', requireActor(), async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = getActor(res);
      assertLaunchpadAccess(actor);
      const allServices = await deps.repository.listServices();
      const services = allServices.filter((s) => canReadTeamResource(actor, s.ownerTeam));
      res.status(200).json({ services });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/services/:id', requireActor(), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = getActor(res);
      assertLaunchpadAccess(actor);
      const service = await deps.repository.getServiceById(String(req.params.id));
      if (!service) throw new AppError(404, 'NOT_FOUND', 'Service not found.');
      assertCanReadTeamResource(actor, service.ownerTeam);
      const targetMapped =
        executor.mode === 'fixture' ||
        Boolean(deps.config.dokployAppMap[service.id] && deps.config.dokployImageRepoMap[service.id]);
      res.status(200).json({ service, targetMapped });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/intents', requireActor(), async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = getActor(res);
      assertLaunchpadAccess(actor);
      const [allIntents, allServices] = await Promise.all([
        deps.repository.listIntents(),
        deps.repository.listServices(),
      ]);
      const allowedServiceIds = new Set(
        allServices.filter((s) => canReadTeamResource(actor, s.ownerTeam)).map((s) => s.id)
      );
      const intents = allIntents.filter((i) => allowedServiceIds.has(i.serviceId));
      res.status(200).json({ intents });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/intents/:id', requireActor(), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = getActor(res);
      assertLaunchpadAccess(actor);
      const bundle = await deps.repository.getIntentDetail(String(req.params.id));
      if (!bundle) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');
      const service = await deps.repository.getServiceById(bundle.intent.serviceId);
      if (!service) throw new AppError(404, 'NOT_FOUND', 'Service for intent not found.');
      assertCanReadTeamResource(actor, service.ownerTeam);
      const targetMapped =
        executor.mode === 'fixture' ||
        Boolean(deps.config.dokployAppMap[service.id] && deps.config.dokployImageRepoMap[service.id]);
      res.status(200).json({ ...bundle, service, targetMapped });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/v1/intents', requireActor({ fresh: true }), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = getActor(res);
      const idempotencyKey = req.headers['idempotency-key'];
      if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length < 8 || idempotencyKey.trim().length > 128) {
        throw new AppError(
          400,
          'IDEMPOTENCY_KEY_REQUIRED',
          'Header Idempotency-Key (8–128 characters) is required for creating a deployment intent.'
        );
      }

      const parsed = CreateIntentInputSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Invalid deployment intent payload.', parsed.error.flatten());
      }

      const service = await deps.repository.getServiceById(parsed.data.serviceId);
      if (!service) throw new AppError(404, 'NOT_FOUND', 'Service not found.');
      if (service.environment !== parsed.data.environment || service.repo !== parsed.data.repo) {
        throw new AppError(
          422,
          'VALIDATION_ERROR',
          'Deployment intent repo or environment does not match the registered service target.'
        );
      }

      assertCanCreateIntent(actor, service);

      const artifactDigest = parsed.data.artifactDigest ?? null;
      if (deps.config.requireArtifactDigest && !artifactDigest) {
        throw new AppError(
          422,
          'ARTIFACT_DIGEST_REQUIRED',
          'An immutable OCI artifact digest (sha256:...) is required in this deployment mode.'
        );
      }
      const intentSha256 = computeIntentSha256({
        serviceId: parsed.data.serviceId,
        environment: parsed.data.environment,
        repo: parsed.data.repo,
        commitSha: parsed.data.commitSha,
        artifactDigest,
        configSchemaVersion: parsed.data.configSchemaVersion,
      });

      const { intent, replayed } = await deps.repository.createIntent({
        serviceId: parsed.data.serviceId,
        environment: parsed.data.environment,
        repo: parsed.data.repo,
        commitSha: parsed.data.commitSha,
        artifactDigest,
        configSchemaVersion: parsed.data.configSchemaVersion,
        summary: parsed.data.summary,
        intentSha256,
        idempotencyKey: idempotencyKey.trim(),
        requestedBy: actor,
        dataSource: deps.identity.mode === 'fixture' ? 'synthetic_fixture' : 'database',
        requestId: getRequestId(res),
      });

      res.status(replayed ? 200 : 201).json({ intent, replayed });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/v1/intents/:id/preflight',
    requireActor({ fresh: true }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = getActor(res);
        const parsed = PreflightInputSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new AppError(422, 'VALIDATION_ERROR', 'Invalid preflight payload.', parsed.error.flatten());
        }

        const intent = await deps.repository.getIntentById(String(req.params.id));
        if (!intent) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');
        const service = await deps.repository.getServiceById(intent.serviceId);
        if (!service) throw new AppError(404, 'NOT_FOUND', 'Service not found.');

        assertCanCreateIntent(actor, service);

        const report = runPreflight(service, intent, parsed.data);
        const updated = await deps.repository.recordPreflight(intent.id, report, actor, getRequestId(res));
        if (!report.ok) {
          res.status(422).json({ intent: updated, preflight: report, code: 'PREFLIGHT_FAILED' });
          return;
        }
        res.status(200).json({ intent: updated, preflight: report });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/v1/intents/:id/approve',
    requireActor({ fresh: true }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = getActor(res);
        const parsed = ApproveIntentInputSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(422, 'VALIDATION_ERROR', 'Invalid approval payload.', parsed.error.flatten());
        }

        const intent = await deps.repository.getIntentById(String(req.params.id));
        if (!intent) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');
        const service = await deps.repository.getServiceById(intent.serviceId);
        if (!service) throw new AppError(404, 'NOT_FOUND', 'Service for intent not found.');

        assertCanApproveIntent(actor, service, intent, parsed.data.expectedIntentSha256);

        const approved = await deps.repository.approveIntent({
          intentId: intent.id,
          expectedIntentSha256: parsed.data.expectedIntentSha256,
          rationale: parsed.data.rationale,
          reviewer: actor,
          requestId: getRequestId(res),
        });

        res.status(200).json({ intent: approved });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/v1/intents/:id/dispatch',
    requireActor({ fresh: true }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = getActor(res);
        const parsed = DispatchInputSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new AppError(422, 'VALIDATION_ERROR', 'Invalid dispatch payload.', parsed.error.flatten());
        }

        const intent = await deps.repository.getIntentById(String(req.params.id));
        if (!intent) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');
        const service = await deps.repository.getServiceById(intent.serviceId);
        if (!service) throw new AppError(404, 'NOT_FOUND', 'Service not found.');

        assertCanDispatchOrReconcile(actor, service);

        // Verify persisted intent integrity before any executor call (defense in depth).
        const recomputedSha = computeIntentSha256({
          serviceId: intent.serviceId,
          environment: intent.environment,
          repo: intent.repo,
          commitSha: intent.commitSha,
          artifactDigest: intent.artifactDigest,
          configSchemaVersion: intent.configSchemaVersion,
        });
        if (recomputedSha !== intent.intentSha256) {
          throw new AppError(
            409,
            'INTENT_HASH_MISMATCH',
            'Persisted intent fields no longer match the approved intent SHA-256 hash.'
          );
        }

        if (deps.config.requireArtifactDigest && !intent.artifactDigest) {
          throw new AppError(
            422,
            'ARTIFACT_DIGEST_REQUIRED',
            'Dispatch blocked: immutable OCI artifact digest (sha256:...) is required.'
          );
        }

        if (executor.mode === 'disabled') {
          throw new AppError(
            503,
            'EXECUTOR_UNAVAILABLE',
            'Automated deployment dispatch is disabled under the active security hold.'
          );
        }

        const applicationId = resolveExecutorApplicationId(service.id);
        const expectedImageRepo =
          executor.mode === 'dokploy' ? deps.config.dokployImageRepoMap[service.id] ?? null : null;
        if (executor.mode === 'dokploy' && !expectedImageRepo) {
          throw new AppError(
            503,
            'EXECUTOR_TARGET_UNMAPPED',
            `Service "${service.id}" has no trusted OCI image repository mapping in DOKPLOY_IMAGE_REPO_MAP.`
          );
        }

        const correlationId = randomUUID();
        await deps.repository.beginDispatch(intent.id, correlationId, executor.mode, actor, getRequestId(res));

        activeDispatches.add(intent.id);
        let result;
        try {
          result = await executor.dispatch({
            correlationId,
            serviceId: service.id,
            environment: service.environment,
            applicationId,
            expectedImageRepo,
            commitSha: intent.commitSha,
            artifactDigest: intent.artifactDigest,
            ...(executor.mode === 'fixture' && deps.config.nodeEnv !== 'production' && parsed.data.simulateOutcome
              ? { simulateOutcome: parsed.data.simulateOutcome }
              : {}),
          });
        } finally {
          activeDispatches.delete(intent.id);
        }

        const { intent: updated, execution } = await deps.repository.completeDispatch({
          intentId: intent.id,
          correlationId,
          executorMode: executor.mode,
          outcome: result.outcome,
          externalDeploymentId: result.externalDeploymentId,
          errorCode: result.errorCode,
          errorSummary: result.errorSummary,
          actor,
          requestId: getRequestId(res),
        });

        const httpStatus = result.outcome === 'dispatched' ? 202 : result.outcome === 'unknown_reconcile' ? 504 : 502;
        res.status(httpStatus).json({ intent: updated, execution });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/v1/intents/:id/reconcile/lookup',
    requireActor({ fresh: true }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = getActor(res);
        const bundle = await deps.repository.getIntentDetail(String(req.params.id));
        if (!bundle) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');
        const service = await deps.repository.getServiceById(bundle.intent.serviceId);
        if (!service) throw new AppError(404, 'NOT_FOUND', 'Service not found.');

        assertCanDispatchOrReconcile(actor, service);

        const latestExec = bundle.executions[0];
        if (!latestExec) {
          throw new AppError(
            409,
            'INVALID_STATE_TRANSITION',
            'No execution attempt exists to query for this deployment intent.'
          );
        }

        if (executor.mode === 'disabled') {
          throw new AppError(
            503,
            'EXECUTOR_UNAVAILABLE',
            'Automated deployment dispatch is disabled under the active security hold.'
          );
        }

        const applicationId = resolveExecutorApplicationId(service.id);
        let lookup;
        try {
          lookup = await executor.lookupByCorrelation(applicationId, latestExec.correlationId);
        } catch {
          throw new AppError(
            503,
            'EXECUTOR_UNAVAILABLE',
            `Could not query ${executor.mode} deployment history for correlation reconciliation.`
          );
        }

        await deps.repository.appendAuditEvent({
          intentId: bundle.intent.id,
          eventType: 'intent.reconciliation_queried',
          actor,
          requestId: getRequestId(res),
          metadata: {
            correlationId: latestExec.correlationId,
            executorMode: executor.mode,
            found: lookup.found,
            externalDeploymentId: lookup.externalDeploymentId,
            status: lookup.status,
          },
        });

        res.status(200).json({
          correlationId: latestExec.correlationId,
          executorMode: executor.mode,
          ...lookup,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/v1/intents/:id/reconcile',
    requireActor({ fresh: true }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = getActor(res);
        const parsed = ReconcileInputSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(422, 'VALIDATION_ERROR', 'Invalid reconciliation payload.', parsed.error.flatten());
        }

        const intent = await deps.repository.getIntentById(String(req.params.id));
        if (!intent) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');
        const service = await deps.repository.getServiceById(intent.serviceId);
        if (!service) throw new AppError(404, 'NOT_FOUND', 'Service not found.');

        assertCanDispatchOrReconcile(actor, service);

        if (activeDispatches.has(intent.id)) {
          throw new AppError(
            409,
            'RECONCILIATION_REQUIRED',
            'Dispatch request is actively executing. Wait for completion before reconciling.'
          );
        }

        if (executor.mode === 'disabled') {
          throw new AppError(
            503,
            'EXECUTOR_UNAVAILABLE',
            'Reconciliation is disabled under the active security hold to preserve executor history evidence requirements.'
          );
        }

        if (executor.mode === 'dokploy') {
          const bundle = await deps.repository.getIntentDetail(intent.id);
          const latestExec = bundle?.executions[0];
          const lastQuery = bundle?.auditEvents.find(
            (ev) =>
              ev.eventType === 'intent.reconciliation_queried' &&
              ev.metadata['correlationId'] === latestExec?.correlationId
          );
          if (!latestExec || !lastQuery) {
            throw new AppError(
              409,
              'RECONCILIATION_REQUIRED',
              'Query Dokploy deployment history (/reconcile/lookup) for this execution before recording a terminal resolution.'
            );
          }

          const found = lastQuery.metadata['found'] === true;
          const queriedExtId =
            typeof lastQuery.metadata['externalDeploymentId'] === 'string' &&
            lastQuery.metadata['externalDeploymentId'].trim().length > 0
              ? lastQuery.metadata['externalDeploymentId'].trim()
              : null;
          const queriedStatus =
            typeof lastQuery.metadata['status'] === 'string'
              ? lastQuery.metadata['status'].trim().toLowerCase()
              : '';

          if (parsed.data.resolution === 'confirmed_running') {
            const suppliedExtId = parsed.data.externalDeploymentId?.trim() ?? '';
            if (!suppliedExtId) {
              throw new AppError(
                422,
                'VALIDATION_ERROR',
                'externalDeploymentId is required when confirming a running deployment in dokploy mode.'
              );
            }
            if (!found || !queriedExtId || suppliedExtId !== queriedExtId) {
              throw new AppError(
                409,
                'RECONCILIATION_REQUIRED',
                'Cannot confirm running without a matching, nonempty deployment ID from Dokploy history lookup.'
              );
            }
            if (!ACTIVE_OR_DONE_STATUSES.has(queriedStatus)) {
              throw new AppError(
                409,
                'RECONCILIATION_REQUIRED',
                `Cannot confirm running when Dokploy history reports status "${queriedStatus || 'unknown'}".`
              );
            }
          }

          if (parsed.data.resolution === 'confirmed_failed') {
            if (!found || !TERMINAL_FAILED_STATUSES.has(queriedStatus)) {
              throw new AppError(
                409,
                'RECONCILIATION_REQUIRED',
                `Cannot confirm failed unless Dokploy history explicitly reports a terminal failed/cancelled record (found=${String(found)}, status="${queriedStatus || 'unknown'}"). Absent or inconclusive evidence keeps the single-writer lock held.`
              );
            }
          }
        }

        const result = await deps.repository.reconcileIntent({
          intentId: intent.id,
          resolution: parsed.data.resolution,
          externalDeploymentId: parsed.data.externalDeploymentId ?? null,
          note: parsed.data.note,
          actor,
          requestId: getRequestId(res),
        });

        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/v1/intents/:id/verify-readiness',
    requireActor({ fresh: true }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = getActor(res);
        const parsed = VerifyReadinessInputSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw new AppError(422, 'VALIDATION_ERROR', 'Invalid readiness verification payload.', parsed.error.flatten());
        }

        const intent = await deps.repository.getIntentById(String(req.params.id));
        if (!intent) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');
        const service = await deps.repository.getServiceById(intent.serviceId);
        if (!service) throw new AppError(404, 'NOT_FOUND', 'Service not found.');

        assertCanDispatchOrReconcile(actor, service);

        if (activeDispatches.has(intent.id)) {
          throw new AppError(
            409,
            'INVALID_STATE_TRANSITION',
            'Cannot verify readiness while dispatch is actively executing.'
          );
        }

        const defaultTargetUrl = `https://${service.fqdnPolicy}${service.readinessPath}`;
        const allowOverride = isReadinessOverrideAllowed();
        let targetUrl = defaultTargetUrl;
        if (parsed.data.targetUrl) {
          if (parsed.data.targetUrl !== defaultTargetUrl && !allowOverride) {
            throw new AppError(
              403,
              'READINESS_TARGET_DENIED',
              'Custom readiness target URL overrides are forbidden outside nonproduction fixture mode.'
            );
          }
          targetUrl = parsed.data.targetUrl;
        }

        const probe = await readinessProbe({
          targetUrl,
          expectedServiceId: service.id,
          expectedRevision: intent.commitSha,
          expectedDigest: intent.artifactDigest,
          allowLoopbackHttp: allowOverride,
        });

        const { intent: updated, evidence } = await deps.repository.recordReadinessCheck({
          intentId: intent.id,
          targetUrl: probe.targetUrl,
          classification: probe.classification,
          observedServiceId: probe.observedServiceId,
          observedRevision: probe.observedRevision,
          observedDigest: probe.observedDigest,
          httpStatus: probe.httpStatus,
          tlsVerified: probe.tlsVerified,
          detail: probe.detail,
          actor,
          requestId: getRequestId(res),
        });

        res.status(probe.classification === 'verified_ready' ? 200 : 503).json({ intent: updated, evidence });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get('/api/v1/audit-events', requireActor(), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = getActor(res);
      assertLaunchpadAccess(actor);
      const intentId = typeof req.query.intentId === 'string' ? req.query.intentId : undefined;
      if (intentId) {
        const intent = await deps.repository.getIntentById(intentId);
        if (!intent) {
          res.status(200).json({ events: [] });
          return;
        }
        const service = await deps.repository.getServiceById(intent.serviceId);
        if (!service) {
          res.status(200).json({ events: [] });
          return;
        }
        assertCanReadTeamResource(actor, service.ownerTeam);
        const events = await deps.repository.listAuditEvents(intentId);
        res.status(200).json({ events });
        return;
      }

      const [allEvents, allIntents, allServices] = await Promise.all([
        deps.repository.listAuditEvents(),
        deps.repository.listIntents(),
        deps.repository.listServices(),
      ]);
      const allowedServiceIds = new Set(
        allServices.filter((s) => canReadTeamResource(actor, s.ownerTeam)).map((s) => s.id)
      );
      const allowedIntentIds = new Set(
        allIntents.filter((i) => allowedServiceIds.has(i.serviceId)).map((i) => i.id)
      );
      const isAdmin = actor.launchpadRoles.includes('admin');
      const events = allEvents.filter((ev) =>
        ev.intentId ? allowedIntentIds.has(ev.intentId) : isAdmin
      );
      res.status(200).json({ events });
    } catch (err) {
      next(err);
    }
  });

  app.use((_req: Request, res: Response) => {
    sendProblem(res, getRequestId(res), 404, 'NOT_FOUND', 'Route not found.');
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const requestId = getRequestId(res);
    if (err instanceof AppError) {
      return sendProblem(res, requestId, err.status, err.code, err.message, err.details);
    }
    if (err instanceof IdentityUnavailableError) {
      return sendProblem(res, requestId, 503, 'IDENTITY_UNAVAILABLE', err.message);
    }
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
      return sendProblem(res, requestId, 400, 'VALIDATION_ERROR', 'Malformed JSON request body.');
    }
    deps.logger.error(
      { requestId, err: err instanceof Error ? { name: err.name, message: err.message } : String(err) },
      'unhandled_error'
    );
    return sendProblem(res, requestId, 500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
  });

  return app;
}
