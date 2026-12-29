import { createHash } from 'node:crypto';
import { z } from 'zod';
export { sanitizeReturnPath } from './paths.ts';

/** Launchpad-owned authorization roles (Core membership alone never grants these). */
export const LaunchpadRoleSchema = z.enum(['requester', 'reviewer', 'admin']);
export type LaunchpadRole = z.infer<typeof LaunchpadRoleSchema>;

/** Explicit provenance tag distinguishing synthetic fixtures from live Core v3 / DB data. */
export const IdentityProviderModeSchema = z.enum(['fixture', 'core-v3']);
export type IdentityProviderMode = z.infer<typeof IdentityProviderModeSchema>;

export const DataSourceSchema = z.enum(['synthetic_fixture', 'database', 'live_probe']);
export type DataSource = z.infer<typeof DataSourceSchema>;

export const ServiceTypeSchema = z.enum(['service', 'website', 'worker']);
export const ServiceLifecycleSchema = z.enum(['experimental', 'production', 'deprecated', 'retired']);
export const EnvironmentNameSchema = z.enum(['development', 'staging']);

/** Verified actor identity (UUID id matches LSCS Core v3 — never DLSU student IDs). */
export const IdentityPrincipalSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email().refine((val) => val.toLowerCase().endsWith('@dlsu.edu.ph'), {
    message: 'Only @dlsu.edu.ph accounts are eligible.',
  }),
  fullName: z.string().min(1).max(160),
  positionId: z.string().min(1).max(32),
  committeeId: z.string().min(1).max(32).nullable(),
  divisionId: z.string().min(1).max(32).nullable(),
  coreRoles: z.array(z.string().min(1).max(64)).readonly(),
  launchpadRoles: z.array(LaunchpadRoleSchema).readonly(),
  teams: z.array(z.string().min(1).max(64)).readonly(),
  provider: IdentityProviderModeSchema,
});
export type IdentityPrincipal = z.infer<typeof IdentityPrincipalSchema>;

/** Backstage-inspired minimal catalog descriptor (no secret values ever stored here). */
export const ServiceDescriptorSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/),
  name: z.string().min(1).max(120),
  system: z.string().min(1).max(64),
  type: ServiceTypeSchema,
  lifecycle: ServiceLifecycleSchema,
  ownerTeam: z.string().min(1).max(64),
  backupOwnerTeam: z.string().min(1).max(64),
  repo: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
  environment: EnvironmentNameSchema,
  fqdnPolicy: z.string().min(3).max(253),
  readinessPath: z.string().startsWith('/').max(128),
  requiredConfigKeys: z.array(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/)).readonly(),
  autoDeployDisabled: z.boolean(),
  dataSource: DataSourceSchema,
  docsUrl: z.string().url().optional(),
  runbookUrl: z.string().url().optional(),
});
export type ServiceDescriptor = z.infer<typeof ServiceDescriptorSchema>;

export const IntentStatusSchema = z.enum([
  'pending_review',
  'approved',
  'rejected',
  'dispatching',
  'verified_ready',
  'failed',
  'unknown_reconcile',
]);
export type IntentStatus = z.infer<typeof IntentStatusSchema>;

export const PreflightCheckItemSchema = z.object({
  check: z.enum(['config_keys', 'single_writer_auto_deploy', 'route_policy', 'target_match']),
  ok: z.boolean(),
  detail: z.string().min(1).max(300),
});
export type PreflightCheckItem = z.infer<typeof PreflightCheckItemSchema>;

export const PreflightReportSchema = z.object({
  ok: z.boolean(),
  checkedAt: z.string().datetime(),
  missingKeys: z.array(z.string()).readonly(),
  routeCollisionOwner: z.string().nullable(),
  checks: z.array(PreflightCheckItemSchema).readonly(),
});
export type PreflightReport = z.infer<typeof PreflightReportSchema>;

/** Names ONLY — never pass secret values into preflight requests. */
export const PreflightInputSchema = z.object({
  presentConfigKeys: z.array(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/)).default([]),
  requestedFqdn: z.string().min(3).max(253).optional(),
  activeRoutes: z.record(z.string(), z.string()).optional(),
});
export type PreflightInput = z.infer<typeof PreflightInputSchema>;

export const DispatchOutcomeSchema = z.enum(['dispatched', 'failed', 'unknown_reconcile']);
export type DispatchOutcome = z.infer<typeof DispatchOutcomeSchema>;

export const DispatchInputSchema = z.object({
  /** Only honored by the synthetic fixture executor in nonproduction tests. */
  simulateOutcome: z.enum(['ok', 'timeout', 'error']).optional(),
});
export type DispatchInput = z.infer<typeof DispatchInputSchema>;

export const ReconcileInputSchema = z.object({
  resolution: z.enum(['confirmed_running', 'confirmed_failed']),
  externalDeploymentId: z.string().min(1).max(128).nullable().optional(),
  note: z.string().min(5).max(400),
});
export type ReconcileInput = z.infer<typeof ReconcileInputSchema>;

export const ReadinessClassificationSchema = z.enum([
  'verified_ready',
  'wrong_identity_or_revision',
  'wrong_response',
  'not_ready',
  'tls_invalid',
  'unknown',
]);
export type ReadinessClassification = z.infer<typeof ReadinessClassificationSchema>;

export const VerifyReadinessInputSchema = z.object({
  targetUrl: z.string().url().optional(),
});
export type VerifyReadinessInput = z.infer<typeof VerifyReadinessInputSchema>;

export const DeploymentExecutionSchema = z.object({
  id: z.string().uuid(),
  intentId: z.string().uuid(),
  correlationId: z.string().min(1).max(128),
  externalDeploymentId: z.string().nullable(),
  executorMode: z.enum(['fixture', 'dokploy']),
  outcome: DispatchOutcomeSchema,
  errorCode: z.string().nullable(),
  errorSummary: z.string().nullable(),
  reconciledAt: z.string().datetime().nullable(),
  reconciliationNote: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type DeploymentExecution = z.infer<typeof DeploymentExecutionSchema>;

export const ReadinessEvidenceSchema = z.object({
  id: z.string().uuid(),
  intentId: z.string().uuid(),
  classification: ReadinessClassificationSchema,
  targetUrl: z.string(),
  observedServiceId: z.string().nullable(),
  observedRevision: z.string().nullable(),
  observedDigest: z.string().nullable(),
  httpStatus: z.number().int().nullable(),
  tlsVerified: z.boolean(),
  detail: z.string(),
  checkedAt: z.string().datetime(),
});
export type ReadinessEvidence = z.infer<typeof ReadinessEvidenceSchema>;

export const CreateIntentInputSchema = z.object({
  serviceId: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/),
  environment: EnvironmentNameSchema,
  repo: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
  commitSha: z.string().regex(/^[0-9a-f]{40}$/, 'Expected full 40-character lowercase Git commit SHA.'),
  artifactDigest: z
    .string()
    .regex(/^sha256:[0-9a-f]{64}$/, 'Expected immutable OCI sha256 digest.')
    .nullable()
    .optional(),
  configSchemaVersion: z.string().regex(/^[0-9]+(\.[0-9]+){0,2}$/),
  summary: z.string().min(3).max(240),
});
export type CreateIntentInput = z.infer<typeof CreateIntentInputSchema>;

export const ApproveIntentInputSchema = z.object({
  expectedIntentSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/, 'Expected 64-character SHA-256 hash of the reviewed intent.'),
  rationale: z.string().min(3).max(300),
});
export type ApproveIntentInput = z.infer<typeof ApproveIntentInputSchema>;

export const DeploymentIntentSchema = z.object({
  id: z.string().uuid(),
  serviceId: z.string(),
  environment: EnvironmentNameSchema,
  repo: z.string(),
  commitSha: z.string(),
  artifactDigest: z.string().nullable(),
  configSchemaVersion: z.string(),
  summary: z.string(),
  intentSha256: z.string().regex(/^[0-9a-f]{64}$/),
  idempotencyKey: z.string().min(8).max(128),
  status: IntentStatusSchema,
  requestedById: z.string().uuid(),
  requestedByEmail: z.string().email(),
  approvedById: z.string().uuid().nullable(),
  approvedByEmail: z.string().email().nullable(),
  approvedAt: z.string().datetime().nullable(),
  preflightPassedAt: z.string().datetime().nullable(),
  preflightReport: PreflightReportSchema.nullable(),
  dataSource: DataSourceSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type DeploymentIntent = z.infer<typeof DeploymentIntentSchema>;

export const AuditEventSchema = z.object({
  id: z.string().uuid(),
  intentId: z.string().uuid().nullable(),
  eventType: z.string().min(1).max(64),
  actorId: z.string().uuid().nullable(),
  actorEmail: z.string().email().nullable(),
  requestId: z.string().min(1).max(128),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.string().datetime(),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;

/** RFC-7807 compatible API error envelope with machine-readable code & requestId. */
export const ProblemCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'SELF_APPROVAL_DENIED',
  'CSRF_ORIGIN_DENIED',
  'NOT_FOUND',
  'INTENT_HASH_MISMATCH',
  'SINGLE_WRITER_CONFLICT',
  'INVALID_STATE_TRANSITION',
  'PREFLIGHT_REQUIRED',
  'PREFLIGHT_FAILED',
  'IDEMPOTENCY_KEY_REQUIRED',
  'IDEMPOTENCY_KEY_REUSED',
  'RECONCILIATION_REQUIRED',
  'READINESS_NOT_VERIFIED',
  'READINESS_TARGET_DENIED',
  'ARTIFACT_DIGEST_REQUIRED',
  'EXECUTOR_TARGET_UNMAPPED',
  'EXECUTOR_UNAVAILABLE',
  'RATE_LIMITED',
  'IDENTITY_UNAVAILABLE',
  'DATABASE_UNAVAILABLE',
  'INTERNAL_ERROR',
]);
export type ProblemCode = z.infer<typeof ProblemCodeSchema>;

export const ProblemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int().min(400).max(599),
  code: ProblemCodeSchema,
  detail: z.string(),
  requestId: z.string(),
  details: z.unknown().optional(),
});
export type ProblemDetails = z.infer<typeof ProblemDetailsSchema>;

/**
 * Deterministic SHA-256 over the immutable deployment intent fields.
 * Any change to service, env, repo, commit SHA, digest, or config schema invalidates approval.
 */
export function computeIntentSha256(input: {
  serviceId: string;
  environment: string;
  repo: string;
  commitSha: string;
  artifactDigest: string | null;
  configSchemaVersion: string;
}): string {
  const canonical = JSON.stringify({
    artifactDigest: input.artifactDigest ?? null,
    commitSha: input.commitSha,
    configSchemaVersion: input.configSchemaVersion,
    environment: input.environment,
    repo: input.repo,
    serviceId: input.serviceId,
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}
