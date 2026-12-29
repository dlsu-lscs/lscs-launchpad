import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type {
  AuditEvent,
  DeploymentExecution,
  DeploymentIntent,
  DispatchOutcome,
  IdentityPrincipal,
  IntentStatus,
  PreflightReport,
  ReadinessEvidence,
  ServiceDescriptor,
} from '@lscs-launchpad/shared';
import * as schema from './schema.ts';
import { AppError } from '../http/errors.ts';

export type CreateIntentRecordInput = {
  serviceId: string;
  environment: 'development' | 'staging';
  repo: string;
  commitSha: string;
  artifactDigest: string | null;
  configSchemaVersion: string;
  summary: string;
  intentSha256: string;
  idempotencyKey: string;
  requestedBy: IdentityPrincipal;
  dataSource: 'synthetic_fixture' | 'database';
  requestId: string;
};

export type ApproveIntentRecordInput = {
  intentId: string;
  expectedIntentSha256: string;
  rationale: string;
  reviewer: IdentityPrincipal;
  requestId: string;
};

export type CompleteDispatchInput = {
  intentId: string;
  correlationId: string;
  executorMode: 'fixture' | 'dokploy';
  outcome: DispatchOutcome;
  externalDeploymentId: string | null;
  errorCode: string | null;
  errorSummary: string | null;
  actor: IdentityPrincipal;
  requestId: string;
};

export type ReconcileIntentInput = {
  intentId: string;
  resolution: 'confirmed_running' | 'confirmed_failed';
  externalDeploymentId: string | null;
  note: string;
  actor: IdentityPrincipal;
  requestId: string;
};

export type RecordReadinessInput = {
  intentId: string;
  targetUrl: string;
  classification: ReadinessEvidence['classification'];
  observedServiceId: string | null;
  observedRevision: string | null;
  observedDigest: string | null;
  httpStatus: number | null;
  tlsVerified: boolean;
  detail: string;
  actor: IdentityPrincipal;
  requestId: string;
};

export type IntentDetailBundle = {
  intent: DeploymentIntent;
  executions: DeploymentExecution[];
  readinessChecks: ReadinessEvidence[];
  auditEvents: AuditEvent[];
};

export interface LaunchpadRepository {
  listServices(): Promise<ServiceDescriptor[]>;
  getServiceById(id: string): Promise<ServiceDescriptor | null>;
  listIntents(): Promise<DeploymentIntent[]>;
  getIntentById(id: string): Promise<DeploymentIntent | null>;
  getIntentDetail(id: string): Promise<IntentDetailBundle | null>;
  createIntent(input: CreateIntentRecordInput): Promise<{ intent: DeploymentIntent; replayed: boolean }>;
  recordPreflight(
    intentId: string,
    report: PreflightReport,
    actor: IdentityPrincipal,
    requestId: string
  ): Promise<DeploymentIntent>;
  approveIntent(input: ApproveIntentRecordInput): Promise<DeploymentIntent>;
  beginDispatch(
    intentId: string,
    correlationId: string,
    executorMode: 'fixture' | 'dokploy',
    actor: IdentityPrincipal,
    requestId: string
  ): Promise<DeploymentIntent>;
  completeDispatch(input: CompleteDispatchInput): Promise<{ intent: DeploymentIntent; execution: DeploymentExecution }>;
  reconcileIntent(input: ReconcileIntentInput): Promise<{ intent: DeploymentIntent; execution: DeploymentExecution | null }>;
  recordReadinessCheck(input: RecordReadinessInput): Promise<{ intent: DeploymentIntent; evidence: ReadinessEvidence }>;
  appendAuditEvent(input: {
    intentId: string | null;
    eventType: string;
    actor: IdentityPrincipal;
    requestId: string;
    metadata: Record<string, unknown>;
  }): Promise<AuditEvent>;
  listAuditEvents(intentId?: string): Promise<AuditEvent[]>;
}

const ACTIVE_STATES = new Set<IntentStatus>([
  'pending_review',
  'approved',
  'dispatching',
  'unknown_reconcile',
]);

export const SYNTHETIC_SERVICES: ReadonlyArray<ServiceDescriptor> = Object.freeze([
  {
    id: 'reference-api',
    name: 'Reference API',
    system: 'launchpad-pilot',
    type: 'service',
    lifecycle: 'experimental',
    ownerTeam: 'reference-team',
    backupOwnerTeam: 'sysfra',
    repo: 'dlsu-lscs/reference-api',
    environment: 'development',
    fqdnPolicy: 'reference-api.dev.dlsu-lscs.org',
    readinessPath: '/readyz',
    requiredConfigKeys: ['APP_ENV', 'PORT'],
    autoDeployDisabled: true,
    dataSource: 'synthetic_fixture',
  },
  {
    id: 'sandbox-web',
    name: 'Sandbox Web',
    system: 'launchpad-pilot',
    type: 'website',
    lifecycle: 'experimental',
    ownerTeam: 'reference-team',
    backupOwnerTeam: 'sysfra',
    repo: 'dlsu-lscs/sandbox-web',
    environment: 'development',
    fqdnPolicy: 'sandbox-web.dev.dlsu-lscs.org',
    readinessPath: '/readyz',
    requiredConfigKeys: ['PUBLIC_ENV'],
    autoDeployDisabled: true,
    dataSource: 'synthetic_fixture',
  },
]);

function mapServiceRow(row: typeof schema.services.$inferSelect): ServiceDescriptor {
  return {
    id: row.id,
    name: row.name,
    system: row.system,
    type: row.type,
    lifecycle: row.lifecycle,
    ownerTeam: row.ownerTeam,
    backupOwnerTeam: row.backupOwnerTeam,
    repo: row.repo,
    environment: row.environment,
    fqdnPolicy: row.fqdnPolicy,
    readinessPath: row.readinessPath,
    requiredConfigKeys: row.requiredConfigKeys,
    autoDeployDisabled: row.autoDeployDisabled,
    dataSource: row.dataSource,
    ...(row.docsUrl ? { docsUrl: row.docsUrl } : {}),
    ...(row.runbookUrl ? { runbookUrl: row.runbookUrl } : {}),
  };
}

function mapIntentRow(row: typeof schema.deploymentIntents.$inferSelect): DeploymentIntent {
  return {
    id: row.id,
    serviceId: row.serviceId,
    environment: row.environment,
    repo: row.repo,
    commitSha: row.commitSha,
    artifactDigest: row.artifactDigest,
    configSchemaVersion: row.configSchemaVersion,
    summary: row.summary,
    intentSha256: row.intentSha256,
    idempotencyKey: row.idempotencyKey,
    status: row.status,
    requestedById: row.requestedById,
    requestedByEmail: row.requestedByEmail,
    approvedById: row.approvedById,
    approvedByEmail: row.approvedByEmail,
    approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    preflightPassedAt: row.preflightPassedAt ? row.preflightPassedAt.toISOString() : null,
    preflightReport: (row.preflightReport ?? null) as PreflightReport | null,
    dataSource: row.dataSource,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapExecutionRow(row: typeof schema.deploymentExecutions.$inferSelect): DeploymentExecution {
  return {
    id: row.id,
    intentId: row.intentId,
    correlationId: row.correlationId,
    externalDeploymentId: row.externalDeploymentId,
    executorMode: row.executorMode,
    outcome: row.outcome,
    errorCode: row.errorCode,
    errorSummary: row.errorSummary,
    reconciledAt: row.reconciledAt ? row.reconciledAt.toISOString() : null,
    reconciliationNote: row.reconciliationNote,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapReadinessRow(row: typeof schema.readinessChecks.$inferSelect): ReadinessEvidence {
  return {
    id: row.id,
    intentId: row.intentId,
    classification: row.classification,
    targetUrl: row.targetUrl,
    observedServiceId: row.observedServiceId,
    observedRevision: row.observedRevision,
    observedDigest: row.observedDigest,
    httpStatus: row.httpStatus,
    tlsVerified: row.tlsVerified,
    detail: row.detail,
    checkedAt: row.checkedAt.toISOString(),
  };
}

function mapAuditRow(row: typeof schema.auditEvents.$inferSelect): AuditEvent {
  return {
    id: row.id,
    intentId: row.intentId,
    eventType: row.eventType,
    actorId: row.actorId,
    actorEmail: row.actorEmail,
    requestId: row.requestId,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    createdAt: row.createdAt.toISOString(),
  };
}

function isPgUniqueViolation(err: unknown, constraintHint: string): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const code = e.code ?? e.cause?.code;
  const constraint = e.constraint ?? e.cause?.constraint ?? '';
  return code === '23505' && constraint.includes(constraintHint);
}

/** Real PostgreSQL Drizzle repository (production & integration target). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_INTENTS_LIMIT = 100;
const DEFAULT_AUDIT_LIMIT = 200;

/** Minimum age before an unreconciled DISPATCH_IN_FLIGHT row may be treated as crashed. */
export const DISPATCH_RECOVERY_GRACE_MS = 60_000;

export class PostgresLaunchpadRepository implements LaunchpadRepository {
  private readonly db: NodePgDatabase<typeof schema>;
  private readonly dispatchRecoveryGraceMs: number;

  constructor(db: NodePgDatabase<typeof schema>, options: { dispatchRecoveryGraceMs?: number } = {}) {
    this.db = db;
    this.dispatchRecoveryGraceMs = options.dispatchRecoveryGraceMs ?? DISPATCH_RECOVERY_GRACE_MS;
  }

  async listServices(): Promise<ServiceDescriptor[]> {
    const rows = await this.db.select().from(schema.services).orderBy(schema.services.name);
    return rows.map(mapServiceRow);
  }

  async getServiceById(id: string): Promise<ServiceDescriptor | null> {
    const [row] = await this.db.select().from(schema.services).where(eq(schema.services.id, id));
    return row ? mapServiceRow(row) : null;
  }

  async listIntents(): Promise<DeploymentIntent[]> {
    const rows = await this.db
      .select()
      .from(schema.deploymentIntents)
      .orderBy(desc(schema.deploymentIntents.createdAt))
      .limit(DEFAULT_INTENTS_LIMIT);
    return rows.map(mapIntentRow);
  }

  async getIntentById(id: string): Promise<DeploymentIntent | null> {
    if (!UUID_RE.test(id)) return null;
    const [row] = await this.db
      .select()
      .from(schema.deploymentIntents)
      .where(eq(schema.deploymentIntents.id, id));
    return row ? mapIntentRow(row) : null;
  }

  async getIntentDetail(id: string): Promise<IntentDetailBundle | null> {
    const intent = await this.getIntentById(id);
    if (!intent) return null;
    const [execRows, readyRows, auditRows] = await Promise.all([
      this.db
        .select()
        .from(schema.deploymentExecutions)
        .where(eq(schema.deploymentExecutions.intentId, id))
        .orderBy(desc(schema.deploymentExecutions.createdAt)),
      this.db
        .select()
        .from(schema.readinessChecks)
        .where(eq(schema.readinessChecks.intentId, id))
        .orderBy(desc(schema.readinessChecks.checkedAt)),
      this.db
        .select()
        .from(schema.auditEvents)
        .where(eq(schema.auditEvents.intentId, id))
        .orderBy(desc(schema.auditEvents.createdAt)),
    ]);
    return {
      intent,
      executions: execRows.map(mapExecutionRow),
      readinessChecks: readyRows.map(mapReadinessRow),
      auditEvents: auditRows.map(mapAuditRow),
    };
  }

  async createIntent(input: CreateIntentRecordInput): Promise<{ intent: DeploymentIntent; replayed: boolean }> {
    const [existing] = await this.db
      .select()
      .from(schema.deploymentIntents)
      .where(eq(schema.deploymentIntents.idempotencyKey, input.idempotencyKey));

    if (existing) {
      if (existing.intentSha256 !== input.intentSha256) {
        throw new AppError(
          409,
          'IDEMPOTENCY_KEY_REUSED',
          'Idempotency-Key was already used for a different deployment intent.'
        );
      }
      return { intent: mapIntentRow(existing), replayed: true };
    }

    try {
      const created = await this.db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(schema.deploymentIntents)
          .values({
            serviceId: input.serviceId,
            environment: input.environment,
            repo: input.repo,
            commitSha: input.commitSha,
            artifactDigest: input.artifactDigest,
            configSchemaVersion: input.configSchemaVersion,
            summary: input.summary,
            intentSha256: input.intentSha256,
            idempotencyKey: input.idempotencyKey,
            status: 'pending_review',
            requestedById: input.requestedBy.id,
            requestedByEmail: input.requestedBy.email,
            dataSource: input.dataSource,
          })
          .returning();

        if (!inserted) {
          throw new AppError(500, 'INTERNAL_ERROR', 'Failed to persist deployment intent.');
        }

        await tx.insert(schema.auditEvents).values({
          intentId: inserted.id,
          eventType: 'intent.created',
          actorId: input.requestedBy.id,
          actorEmail: input.requestedBy.email,
          requestId: input.requestId,
          metadata: {
            serviceId: input.serviceId,
            environment: input.environment,
            commitSha: input.commitSha,
            intentSha256: input.intentSha256,
          },
        });

        return inserted;
      });
      return { intent: mapIntentRow(created), replayed: false };
    } catch (err) {
      if (isPgUniqueViolation(err, 'single_active_writer')) {
        throw new AppError(
          409,
          'SINGLE_WRITER_CONFLICT',
          'Another active deployment intent already holds this service/environment slot.'
        );
      }
      if (isPgUniqueViolation(err, 'idempotency_key')) {
        const [raceRow] = await this.db
          .select()
          .from(schema.deploymentIntents)
          .where(eq(schema.deploymentIntents.idempotencyKey, input.idempotencyKey));
        if (raceRow && raceRow.intentSha256 === input.intentSha256) {
          return { intent: mapIntentRow(raceRow), replayed: true };
        }
        throw new AppError(
          409,
          'IDEMPOTENCY_KEY_REUSED',
          'Idempotency-Key was already used for a different deployment intent.'
        );
      }
      throw err;
    }
  }

  async recordPreflight(
    intentId: string,
    report: PreflightReport,
    actor: IdentityPrincipal,
    requestId: string
  ): Promise<DeploymentIntent> {
    return this.db.transaction(async (tx) => {
      const now = new Date();
      const [updated] = await tx
        .update(schema.deploymentIntents)
        .set({
          preflightReport: report,
          preflightPassedAt: report.ok ? now : null,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.deploymentIntents.id, intentId),
            inArray(schema.deploymentIntents.status, ['pending_review', 'approved'])
          )
        )
        .returning();

      if (!updated) {
        const [exists] = await tx
          .select()
          .from(schema.deploymentIntents)
          .where(eq(schema.deploymentIntents.id, intentId));
        if (!exists) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');
        throw new AppError(
          409,
          'INVALID_STATE_TRANSITION',
          `Cannot run preflight while intent is in status "${exists.status}".`
        );
      }

      await tx.insert(schema.auditEvents).values({
        intentId: updated.id,
        eventType: report.ok ? 'intent.preflight_passed' : 'intent.preflight_failed',
        actorId: actor.id,
        actorEmail: actor.email,
        requestId,
        metadata: {
          ok: report.ok,
          missingKeys: report.missingKeys,
          routeCollisionOwner: report.routeCollisionOwner,
        },
      });

      return mapIntentRow(updated);
    });
  }

  async approveIntent(input: ApproveIntentRecordInput): Promise<DeploymentIntent> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(schema.deploymentIntents)
        .where(eq(schema.deploymentIntents.id, input.intentId));

      if (!current) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');
      if (current.requestedById === input.reviewer.id) {
        throw new AppError(403, 'SELF_APPROVAL_DENIED', 'Requester cannot approve their own deployment intent.');
      }
      if (current.status !== 'pending_review') {
        throw new AppError(
          409,
          'INVALID_STATE_TRANSITION',
          `Intent is in status "${current.status}" and cannot be approved.`
        );
      }
      if (current.intentSha256 !== input.expectedIntentSha256) {
        throw new AppError(
          409,
          'INTENT_HASH_MISMATCH',
          'Reviewed intent hash does not match the current immutable intent.'
        );
      }

      const now = new Date();
      const [updated] = await tx
        .update(schema.deploymentIntents)
        .set({
          status: 'approved',
          approvedById: input.reviewer.id,
          approvedByEmail: input.reviewer.email,
          approvedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.deploymentIntents.id, input.intentId),
            eq(schema.deploymentIntents.status, 'pending_review')
          )
        )
        .returning();

      if (!updated) throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Intent was concurrently modified.');

      await tx.insert(schema.approvalDecisions).values({
        intentId: updated.id,
        reviewerId: input.reviewer.id,
        reviewerEmail: input.reviewer.email,
        decision: 'approved',
        expectedIntentSha256: input.expectedIntentSha256,
        rationale: input.rationale,
        requestId: input.requestId,
      });

      await tx.insert(schema.auditEvents).values({
        intentId: updated.id,
        eventType: 'intent.approved',
        actorId: input.reviewer.id,
        actorEmail: input.reviewer.email,
        requestId: input.requestId,
        metadata: {
          expectedIntentSha256: input.expectedIntentSha256,
          rationale: input.rationale,
        },
      });

      return mapIntentRow(updated);
    });
  }

  async beginDispatch(
    intentId: string,
    correlationId: string,
    executorMode: 'fixture' | 'dokploy',
    actor: IdentityPrincipal,
    requestId: string
  ): Promise<DeploymentIntent> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(schema.deploymentIntents)
        .where(eq(schema.deploymentIntents.id, intentId));

      if (!current) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');
      if (current.status === 'unknown_reconcile') {
        throw new AppError(
          409,
          'RECONCILIATION_REQUIRED',
          'Previous dispatch outcome is uncertain. Reconcile before retrying.'
        );
      }
      if (current.status !== 'approved') {
        throw new AppError(
          409,
          'INVALID_STATE_TRANSITION',
          `Intent is in status "${current.status}" and must be approved before dispatch.`
        );
      }
      if (!current.preflightPassedAt) {
        throw new AppError(409, 'PREFLIGHT_REQUIRED', 'Preflight checks must pass before dispatch.');
      }

      const now = new Date();
      const [updated] = await tx
        .update(schema.deploymentIntents)
        .set({ status: 'dispatching', updatedAt: now })
        .where(
          and(
            eq(schema.deploymentIntents.id, intentId),
            eq(schema.deploymentIntents.status, 'approved')
          )
        )
        .returning();

      if (!updated) throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Intent was concurrently dispatched.');

      // Crash-recovery invariant: persist durable in-flight execution row BEFORE calling external executor.
      await tx.insert(schema.deploymentExecutions).values({
        intentId: updated.id,
        correlationId,
        externalDeploymentId: null,
        executorMode,
        outcome: 'unknown_reconcile',
        errorCode: 'DISPATCH_IN_FLIGHT',
        errorSummary: 'Dispatch in flight; reconcile via correlationId if process restarts before completion.',
        createdAt: now,
        updatedAt: now,
      });

      await tx.insert(schema.auditEvents).values({
        intentId: updated.id,
        eventType: 'intent.dispatch_started',
        actorId: actor.id,
        actorEmail: actor.email,
        requestId,
        metadata: { correlationId, executorMode },
      });

      return mapIntentRow(updated);
    });
  }

  async completeDispatch(
    input: CompleteDispatchInput
  ): Promise<{ intent: DeploymentIntent; execution: DeploymentExecution }> {
    const nextStatus: IntentStatus =
      input.outcome === 'dispatched'
        ? 'dispatching'
        : input.outcome === 'failed'
          ? 'failed'
          : 'unknown_reconcile';

    return this.db.transaction(async (tx) => {
      const now = new Date();
      // Optimistic guard: never overwrite an already-completed or already-reconciled execution row.
      const [execution] = await tx
        .update(schema.deploymentExecutions)
        .set({
          externalDeploymentId: input.externalDeploymentId,
          executorMode: input.executorMode,
          outcome: input.outcome,
          errorCode: input.errorCode,
          errorSummary: input.errorSummary,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.deploymentExecutions.correlationId, input.correlationId),
            eq(schema.deploymentExecutions.intentId, input.intentId),
            eq(schema.deploymentExecutions.errorCode, 'DISPATCH_IN_FLIGHT'),
            isNull(schema.deploymentExecutions.reconciledAt)
          )
        )
        .returning();

      if (!execution) {
        throw new AppError(
          409,
          'INVALID_STATE_TRANSITION',
          'Execution is no longer in flight or was already reconciled.'
        );
      }

      const [updated] = await tx
        .update(schema.deploymentIntents)
        .set({ status: nextStatus, updatedAt: now })
        .where(
          and(
            eq(schema.deploymentIntents.id, input.intentId),
            eq(schema.deploymentIntents.status, 'dispatching')
          )
        )
        .returning();

      if (!updated) {
        throw new AppError(
          409,
          'INVALID_STATE_TRANSITION',
          'Intent is no longer in dispatching state and cannot be overwritten by late dispatch completion.'
        );
      }

      await tx.insert(schema.auditEvents).values({
        intentId: updated.id,
        eventType: `intent.dispatch_${input.outcome}`,
        actorId: input.actor.id,
        actorEmail: input.actor.email,
        requestId: input.requestId,
        metadata: {
          correlationId: input.correlationId,
          executorMode: input.executorMode,
          externalDeploymentId: input.externalDeploymentId,
          errorCode: input.errorCode,
        },
      });

      return { intent: mapIntentRow(updated), execution: mapExecutionRow(execution) };
    });
  }

  async reconcileIntent(
    input: ReconcileIntentInput
  ): Promise<{ intent: DeploymentIntent; execution: DeploymentExecution | null }> {
    const nextStatus: IntentStatus =
      input.resolution === 'confirmed_running' ? 'dispatching' : 'failed';

    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(schema.deploymentIntents)
        .where(eq(schema.deploymentIntents.id, input.intentId));

      if (!current) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');

      const now = new Date();
      const [latestExec] = await tx
        .select()
        .from(schema.deploymentExecutions)
        .where(eq(schema.deploymentExecutions.intentId, input.intentId))
        .orderBy(desc(schema.deploymentExecutions.createdAt))
        .limit(1);

      const canRecoverInFlight =
        current.status === 'dispatching' &&
        latestExec?.outcome === 'unknown_reconcile' &&
        latestExec.errorCode === 'DISPATCH_IN_FLIGHT' &&
        latestExec.reconciledAt === null;

      if (canRecoverInFlight && now.getTime() - latestExec.createdAt.getTime() < this.dispatchRecoveryGraceMs) {
        throw new AppError(
          409,
          'RECONCILIATION_REQUIRED',
          'Dispatch is still within the active in-flight window. Wait for completion or grace-window expiry before crash recovery.'
        );
      }

      if (current.status !== 'unknown_reconcile' && !canRecoverInFlight) {
        throw new AppError(
          409,
          'INVALID_STATE_TRANSITION',
          `Only intents in "unknown_reconcile" status (or stale in-flight crash recovery) can be reconciled (current: "${current.status}").`
        );
      }

      let updatedExec: typeof schema.deploymentExecutions.$inferSelect | null = null;
      if (latestExec) {
        const [e] = await tx
          .update(schema.deploymentExecutions)
          .set({
            reconciledAt: now,
            reconciliationNote: input.note,
            externalDeploymentId: input.externalDeploymentId ?? latestExec.externalDeploymentId,
            outcome: input.resolution === 'confirmed_running' ? 'dispatched' : 'failed',
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.deploymentExecutions.id, latestExec.id),
              eq(schema.deploymentExecutions.outcome, 'unknown_reconcile'),
              isNull(schema.deploymentExecutions.reconciledAt)
            )
          )
          .returning();
        if (!e) {
          throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Execution was concurrently updated or reconciled.');
        }
        updatedExec = e;
      }

      const [updated] = await tx
        .update(schema.deploymentIntents)
        .set({ status: nextStatus, updatedAt: now })
        .where(
          and(
            eq(schema.deploymentIntents.id, input.intentId),
            eq(schema.deploymentIntents.status, current.status)
          )
        )
        .returning();

      if (!updated) throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Intent was concurrently reconciled.');

      await tx.insert(schema.auditEvents).values({
        intentId: updated.id,
        eventType: `intent.reconciled_${input.resolution}`,
        actorId: input.actor.id,
        actorEmail: input.actor.email,
        requestId: input.requestId,
        metadata: {
          resolution: input.resolution,
          externalDeploymentId: input.externalDeploymentId,
          note: input.note,
        },
      });

      return {
        intent: mapIntentRow(updated),
        execution: updatedExec ? mapExecutionRow(updatedExec) : null,
      };
    });
  }

  async recordReadinessCheck(
    input: RecordReadinessInput
  ): Promise<{ intent: DeploymentIntent; evidence: ReadinessEvidence }> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(schema.deploymentIntents)
        .where(eq(schema.deploymentIntents.id, input.intentId));

      if (!current) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');
      if (current.status !== 'dispatching' && current.status !== 'verified_ready') {
        throw new AppError(
          409,
          'INVALID_STATE_TRANSITION',
          `Readiness verification requires "dispatching" or "verified_ready" status (current: "${current.status}").`
        );
      }

      if (current.status === 'dispatching') {
        const [latestExec] = await tx
          .select()
          .from(schema.deploymentExecutions)
          .where(eq(schema.deploymentExecutions.intentId, input.intentId))
          .orderBy(desc(schema.deploymentExecutions.createdAt))
          .limit(1);
        if (latestExec?.errorCode === 'DISPATCH_IN_FLIGHT' && latestExec.outcome === 'unknown_reconcile') {
          throw new AppError(
            409,
            'INVALID_STATE_TRANSITION',
            'Cannot verify readiness while dispatch is still in flight or awaiting completion.'
          );
        }
      }

      const now = new Date();
      const [row] = await tx
        .insert(schema.readinessChecks)
        .values({
          intentId: input.intentId,
          classification: input.classification,
          targetUrl: input.targetUrl,
          observedServiceId: input.observedServiceId,
          observedRevision: input.observedRevision,
          observedDigest: input.observedDigest,
          httpStatus: input.httpStatus,
          tlsVerified: input.tlsVerified,
          detail: input.detail,
          checkedAt: now,
        })
        .returning();

      if (!row) throw new AppError(500, 'INTERNAL_ERROR', 'Failed to record readiness check.');

      let intentRow = current;
      if (input.classification === 'verified_ready' && current.status === 'dispatching') {
        const [updated] = await tx
          .update(schema.deploymentIntents)
          .set({ status: 'verified_ready', updatedAt: now })
          .where(
            and(
              eq(schema.deploymentIntents.id, input.intentId),
              eq(schema.deploymentIntents.status, 'dispatching')
            )
          )
          .returning();
        if (!updated) {
          throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Intent state changed concurrently during readiness verification.');
        }
        intentRow = updated;
      }

      await tx.insert(schema.auditEvents).values({
        intentId: current.id,
        eventType: 'intent.readiness_checked',
        actorId: input.actor.id,
        actorEmail: input.actor.email,
        requestId: input.requestId,
        metadata: {
          classification: input.classification,
          tlsVerified: input.tlsVerified,
          httpStatus: input.httpStatus,
          observedRevision: input.observedRevision,
        },
      });

      return { intent: mapIntentRow(intentRow), evidence: mapReadinessRow(row) };
    });
  }

  async appendAuditEvent(input: {
    intentId: string | null;
    eventType: string;
    actor: IdentityPrincipal;
    requestId: string;
    metadata: Record<string, unknown>;
  }): Promise<AuditEvent> {
    const [row] = await this.db
      .insert(schema.auditEvents)
      .values({
        intentId: input.intentId,
        eventType: input.eventType,
        actorId: input.actor.id,
        actorEmail: input.actor.email,
        requestId: input.requestId,
        metadata: input.metadata,
      })
      .returning();
    if (!row) throw new AppError(500, 'INTERNAL_ERROR', 'Failed to persist audit event.');
    return mapAuditRow(row);
  }

  async listAuditEvents(intentId?: string): Promise<AuditEvent[]> {
    if (intentId && !UUID_RE.test(intentId)) return [];
    const query = intentId
      ? this.db
          .select()
          .from(schema.auditEvents)
          .where(eq(schema.auditEvents.intentId, intentId))
          .orderBy(desc(schema.auditEvents.createdAt))
          .limit(DEFAULT_AUDIT_LIMIT)
      : this.db
          .select()
          .from(schema.auditEvents)
          .orderBy(desc(schema.auditEvents.createdAt))
          .limit(DEFAULT_AUDIT_LIMIT);
    const rows = await query;
    return rows.map(mapAuditRow);
  }
}

/** Synthetic in-memory repository for isolated tests & local fixture development only. */
export class InMemoryLaunchpadRepository implements LaunchpadRepository {
  private readonly services = new Map<string, ServiceDescriptor>();
  private readonly intents = new Map<string, DeploymentIntent>();
  private readonly idempotencyIndex = new Map<string, string>();
  private readonly executions: DeploymentExecution[] = [];
  private readonly readiness: ReadinessEvidence[] = [];
  private readonly audits: AuditEvent[] = [];
  private readonly dispatchRecoveryGraceMs: number;

  constructor(
    initialServices: ReadonlyArray<ServiceDescriptor> = SYNTHETIC_SERVICES,
    options: { dispatchRecoveryGraceMs?: number } = {}
  ) {
    for (const s of initialServices) this.services.set(s.id, s);
    this.dispatchRecoveryGraceMs = options.dispatchRecoveryGraceMs ?? DISPATCH_RECOVERY_GRACE_MS;
  }

  async listServices(): Promise<ServiceDescriptor[]> {
    return [...this.services.values()];
  }

  async getServiceById(id: string): Promise<ServiceDescriptor | null> {
    return this.services.get(id) ?? null;
  }

  async listIntents(): Promise<DeploymentIntent[]> {
    return [...this.intents.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, DEFAULT_INTENTS_LIMIT);
  }

  async getIntentById(id: string): Promise<DeploymentIntent | null> {
    return this.intents.get(id) ?? null;
  }

  async getIntentDetail(id: string): Promise<IntentDetailBundle | null> {
    const intent = this.intents.get(id);
    if (!intent) return null;
    return {
      intent,
      executions: this.executions
        .filter((e) => e.intentId === id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      readinessChecks: this.readiness
        .filter((r) => r.intentId === id)
        .sort((a, b) => b.checkedAt.localeCompare(a.checkedAt)),
      auditEvents: this.audits
        .filter((a) => a.intentId === id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    };
  }

  async createIntent(input: CreateIntentRecordInput): Promise<{ intent: DeploymentIntent; replayed: boolean }> {
    const existingId = this.idempotencyIndex.get(input.idempotencyKey);
    if (existingId) {
      const existing = this.intents.get(existingId);
      if (existing) {
        if (existing.intentSha256 !== input.intentSha256) {
          throw new AppError(
            409,
            'IDEMPOTENCY_KEY_REUSED',
            'Idempotency-Key was already used for a different deployment intent.'
          );
        }
        return { intent: existing, replayed: true };
      }
    }

    for (const existing of this.intents.values()) {
      if (
        existing.serviceId === input.serviceId &&
        existing.environment === input.environment &&
        ACTIVE_STATES.has(existing.status)
      ) {
        throw new AppError(
          409,
          'SINGLE_WRITER_CONFLICT',
          'Another active deployment intent already holds this service/environment slot.'
        );
      }
    }

    const now = new Date().toISOString();
    const intent: DeploymentIntent = {
      id: randomUUID(),
      serviceId: input.serviceId,
      environment: input.environment,
      repo: input.repo,
      commitSha: input.commitSha,
      artifactDigest: input.artifactDigest,
      configSchemaVersion: input.configSchemaVersion,
      summary: input.summary,
      intentSha256: input.intentSha256,
      idempotencyKey: input.idempotencyKey,
      status: 'pending_review',
      requestedById: input.requestedBy.id,
      requestedByEmail: input.requestedBy.email,
      approvedById: null,
      approvedByEmail: null,
      approvedAt: null,
      preflightPassedAt: null,
      preflightReport: null,
      dataSource: input.dataSource,
      createdAt: now,
      updatedAt: now,
    };

    this.intents.set(intent.id, intent);
    this.idempotencyIndex.set(input.idempotencyKey, intent.id);
    this.audits.push({
      id: randomUUID(),
      intentId: intent.id,
      eventType: 'intent.created',
      actorId: input.requestedBy.id,
      actorEmail: input.requestedBy.email,
      requestId: input.requestId,
      metadata: {
        serviceId: input.serviceId,
        environment: input.environment,
        commitSha: input.commitSha,
        intentSha256: input.intentSha256,
      },
      createdAt: now,
    });

    return { intent, replayed: false };
  }

  async recordPreflight(
    intentId: string,
    report: PreflightReport,
    actor: IdentityPrincipal,
    requestId: string
  ): Promise<DeploymentIntent> {
    const current = this.intents.get(intentId);
    if (!current) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');
    if (current.status !== 'pending_review' && current.status !== 'approved') {
      throw new AppError(
        409,
        'INVALID_STATE_TRANSITION',
        `Cannot run preflight while intent is in status "${current.status}".`
      );
    }
    const now = new Date().toISOString();
    const updated: DeploymentIntent = {
      ...current,
      preflightReport: report,
      preflightPassedAt: report.ok ? now : null,
      updatedAt: now,
    };
    this.intents.set(updated.id, updated);
    this.audits.push({
      id: randomUUID(),
      intentId: updated.id,
      eventType: report.ok ? 'intent.preflight_passed' : 'intent.preflight_failed',
      actorId: actor.id,
      actorEmail: actor.email,
      requestId,
      metadata: {
        ok: report.ok,
        missingKeys: report.missingKeys,
        routeCollisionOwner: report.routeCollisionOwner,
      },
      createdAt: now,
    });
    return updated;
  }

  async approveIntent(input: ApproveIntentRecordInput): Promise<DeploymentIntent> {
    const current = this.intents.get(input.intentId);
    if (!current) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');
    if (current.requestedById === input.reviewer.id) {
      throw new AppError(403, 'SELF_APPROVAL_DENIED', 'Requester cannot approve their own deployment intent.');
    }
    if (current.status !== 'pending_review') {
      throw new AppError(
        409,
        'INVALID_STATE_TRANSITION',
        `Intent is in status "${current.status}" and cannot be approved.`
      );
    }
    if (current.intentSha256 !== input.expectedIntentSha256) {
      throw new AppError(
        409,
        'INTENT_HASH_MISMATCH',
        'Reviewed intent hash does not match the current immutable intent.'
      );
    }

    const now = new Date().toISOString();
    const updated: DeploymentIntent = {
      ...current,
      status: 'approved',
      approvedById: input.reviewer.id,
      approvedByEmail: input.reviewer.email,
      approvedAt: now,
      updatedAt: now,
    };
    this.intents.set(updated.id, updated);
    this.audits.push({
      id: randomUUID(),
      intentId: updated.id,
      eventType: 'intent.approved',
      actorId: input.reviewer.id,
      actorEmail: input.reviewer.email,
      requestId: input.requestId,
      metadata: {
        expectedIntentSha256: input.expectedIntentSha256,
        rationale: input.rationale,
      },
      createdAt: now,
    });
    return updated;
  }

  async beginDispatch(
    intentId: string,
    correlationId: string,
    executorMode: 'fixture' | 'dokploy',
    actor: IdentityPrincipal,
    requestId: string
  ): Promise<DeploymentIntent> {
    const current = this.intents.get(intentId);
    if (!current) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');
    if (current.status === 'unknown_reconcile') {
      throw new AppError(
        409,
        'RECONCILIATION_REQUIRED',
        'Previous dispatch outcome is uncertain. Reconcile before retrying.'
      );
    }
    if (current.status !== 'approved') {
      throw new AppError(
        409,
        'INVALID_STATE_TRANSITION',
        `Intent is in status "${current.status}" and must be approved before dispatch.`
      );
    }
    if (!current.preflightPassedAt) {
      throw new AppError(409, 'PREFLIGHT_REQUIRED', 'Preflight checks must pass before dispatch.');
    }

    const now = new Date().toISOString();
    const updated: DeploymentIntent = { ...current, status: 'dispatching', updatedAt: now };
    this.intents.set(updated.id, updated);
    this.executions.push({
      id: randomUUID(),
      intentId: updated.id,
      correlationId,
      externalDeploymentId: null,
      executorMode,
      outcome: 'unknown_reconcile',
      errorCode: 'DISPATCH_IN_FLIGHT',
      errorSummary: 'Dispatch in flight; reconcile via correlationId if process restarts before completion.',
      reconciledAt: null,
      reconciliationNote: null,
      createdAt: now,
      updatedAt: now,
    });
    this.audits.push({
      id: randomUUID(),
      intentId: updated.id,
      eventType: 'intent.dispatch_started',
      actorId: actor.id,
      actorEmail: actor.email,
      requestId,
      metadata: { correlationId, executorMode },
      createdAt: now,
    });
    return updated;
  }

  async completeDispatch(
    input: CompleteDispatchInput
  ): Promise<{ intent: DeploymentIntent; execution: DeploymentExecution }> {
    const current = this.intents.get(input.intentId);
    if (!current) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');
    const now = new Date().toISOString();
    const nextStatus: IntentStatus =
      input.outcome === 'dispatched'
        ? 'dispatching'
        : input.outcome === 'failed'
          ? 'failed'
          : 'unknown_reconcile';

    const existingIdx = this.executions.findIndex(
      (e) =>
        e.correlationId === input.correlationId &&
        e.intentId === input.intentId &&
        e.errorCode === 'DISPATCH_IN_FLIGHT' &&
        e.reconciledAt === null
    );
    if (existingIdx < 0) {
      throw new AppError(
        409,
        'INVALID_STATE_TRANSITION',
        'Execution is no longer in flight or was already reconciled.'
      );
    }
    if (current.status !== 'dispatching') {
      throw new AppError(
        409,
        'INVALID_STATE_TRANSITION',
        'Intent is no longer in dispatching state and cannot be overwritten by late dispatch completion.'
      );
    }

    const execution: DeploymentExecution = {
      ...this.executions[existingIdx]!,
      externalDeploymentId: input.externalDeploymentId,
      executorMode: input.executorMode,
      outcome: input.outcome,
      errorCode: input.errorCode,
      errorSummary: input.errorSummary,
      updatedAt: now,
    };
    this.executions[existingIdx] = execution;

    const updated: DeploymentIntent = { ...current, status: nextStatus, updatedAt: now };
    this.intents.set(updated.id, updated);
    this.audits.push({
      id: randomUUID(),
      intentId: updated.id,
      eventType: `intent.dispatch_${input.outcome}`,
      actorId: input.actor.id,
      actorEmail: input.actor.email,
      requestId: input.requestId,
      metadata: {
        correlationId: input.correlationId,
        executorMode: input.executorMode,
        externalDeploymentId: input.externalDeploymentId,
        errorCode: input.errorCode,
      },
      createdAt: now,
    });
    return { intent: updated, execution };
  }

  async reconcileIntent(
    input: ReconcileIntentInput
  ): Promise<{ intent: DeploymentIntent; execution: DeploymentExecution | null }> {
    const current = this.intents.get(input.intentId);
    if (!current) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');

    const now = new Date().toISOString();
    const execs = this.executions
      .filter((e) => e.intentId === input.intentId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const latestExec = execs[0];
    const canRecoverInFlight =
      current.status === 'dispatching' &&
      latestExec?.outcome === 'unknown_reconcile' &&
      latestExec.errorCode === 'DISPATCH_IN_FLIGHT' &&
      latestExec.reconciledAt === null;

    if (
      canRecoverInFlight &&
      Date.now() - Date.parse(latestExec.createdAt) < this.dispatchRecoveryGraceMs
    ) {
      throw new AppError(
        409,
        'RECONCILIATION_REQUIRED',
        'Dispatch is still within the active in-flight window. Wait for completion or grace-window expiry before crash recovery.'
      );
    }

    if (current.status !== 'unknown_reconcile' && !canRecoverInFlight) {
      throw new AppError(
        409,
        'INVALID_STATE_TRANSITION',
        `Only intents in "unknown_reconcile" status (or stale in-flight crash recovery) can be reconciled (current: "${current.status}").`
      );
    }
    let updatedExec: DeploymentExecution | null = null;
    if (latestExec) {
      if (latestExec.outcome !== 'unknown_reconcile' || latestExec.reconciledAt !== null) {
        throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Execution was concurrently updated or reconciled.');
      }
      const idx = this.executions.indexOf(latestExec);
      updatedExec = {
        ...latestExec,
        reconciledAt: now,
        reconciliationNote: input.note,
        externalDeploymentId: input.externalDeploymentId ?? latestExec.externalDeploymentId,
        outcome: input.resolution === 'confirmed_running' ? 'dispatched' : 'failed',
        updatedAt: now,
      };
      this.executions[idx] = updatedExec;
    }

    const nextStatus: IntentStatus = input.resolution === 'confirmed_running' ? 'dispatching' : 'failed';
    const updated: DeploymentIntent = { ...current, status: nextStatus, updatedAt: now };
    this.intents.set(updated.id, updated);
    this.audits.push({
      id: randomUUID(),
      intentId: updated.id,
      eventType: `intent.reconciled_${input.resolution}`,
      actorId: input.actor.id,
      actorEmail: input.actor.email,
      requestId: input.requestId,
      metadata: {
        resolution: input.resolution,
        externalDeploymentId: input.externalDeploymentId,
        note: input.note,
      },
      createdAt: now,
    });
    return { intent: updated, execution: updatedExec };
  }

  async recordReadinessCheck(
    input: RecordReadinessInput
  ): Promise<{ intent: DeploymentIntent; evidence: ReadinessEvidence }> {
    const current = this.intents.get(input.intentId);
    if (!current) throw new AppError(404, 'NOT_FOUND', 'Deployment intent not found.');
    if (current.status !== 'dispatching' && current.status !== 'verified_ready') {
      throw new AppError(
        409,
        'INVALID_STATE_TRANSITION',
        `Readiness verification requires "dispatching" or "verified_ready" status (current: "${current.status}").`
      );
    }
    if (current.status === 'dispatching') {
      const latestExec = this.executions
        .filter((e) => e.intentId === input.intentId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      if (latestExec?.errorCode === 'DISPATCH_IN_FLIGHT' && latestExec.outcome === 'unknown_reconcile') {
        throw new AppError(
          409,
          'INVALID_STATE_TRANSITION',
          'Cannot verify readiness while dispatch is still in flight or awaiting completion.'
        );
      }
    }

    const now = new Date().toISOString();
    const evidence: ReadinessEvidence = {
      id: randomUUID(),
      intentId: input.intentId,
      classification: input.classification,
      targetUrl: input.targetUrl,
      observedServiceId: input.observedServiceId,
      observedRevision: input.observedRevision,
      observedDigest: input.observedDigest,
      httpStatus: input.httpStatus,
      tlsVerified: input.tlsVerified,
      detail: input.detail,
      checkedAt: now,
    };
    this.readiness.push(evidence);

    const updated: DeploymentIntent =
      input.classification === 'verified_ready' && current.status === 'dispatching'
        ? { ...current, status: 'verified_ready', updatedAt: now }
        : current;
    this.intents.set(updated.id, updated);
    this.audits.push({
      id: randomUUID(),
      intentId: current.id,
      eventType: 'intent.readiness_checked',
      actorId: input.actor.id,
      actorEmail: input.actor.email,
      requestId: input.requestId,
      metadata: {
        classification: input.classification,
        tlsVerified: input.tlsVerified,
        httpStatus: input.httpStatus,
        observedRevision: input.observedRevision,
      },
      createdAt: now,
    });
    return { intent: updated, evidence };
  }

  async appendAuditEvent(input: {
    intentId: string | null;
    eventType: string;
    actor: IdentityPrincipal;
    requestId: string;
    metadata: Record<string, unknown>;
  }): Promise<AuditEvent> {
    const ev: AuditEvent = {
      id: randomUUID(),
      intentId: input.intentId,
      eventType: input.eventType,
      actorId: input.actor.id,
      actorEmail: input.actor.email,
      requestId: input.requestId,
      metadata: input.metadata,
      createdAt: new Date().toISOString(),
    };
    this.audits.push(ev);
    return ev;
  }

  async listAuditEvents(intentId?: string): Promise<AuditEvent[]> {
    const items = intentId ? this.audits.filter((a) => a.intentId === intentId) : [...this.audits];
    return items
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, DEFAULT_AUDIT_LIMIT);
  }
}
