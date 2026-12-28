import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const serviceTypeEnum = pgEnum('service_type', ['service', 'website', 'worker']);
export const serviceLifecycleEnum = pgEnum('service_lifecycle', [
  'experimental',
  'production',
  'deprecated',
  'retired',
]);
export const environmentNameEnum = pgEnum('environment_name', ['development', 'staging']);
export const dataSourceEnum = pgEnum('data_source', ['synthetic_fixture', 'database', 'live_probe']);
export const intentStatusEnum = pgEnum('intent_status', [
  'pending_review',
  'approved',
  'rejected',
  'dispatching',
  'verified_ready',
  'failed',
  'unknown_reconcile',
]);
export const dispatchOutcomeEnum = pgEnum('dispatch_outcome', [
  'dispatched',
  'failed',
  'unknown_reconcile',
]);
export const executorModeEnum = pgEnum('executor_mode', ['fixture', 'dokploy']);
export const readinessClassificationEnum = pgEnum('readiness_classification', [
  'verified_ready',
  'wrong_identity_or_revision',
  'wrong_response',
  'not_ready',
  'tls_invalid',
  'unknown',
]);

/** Minimal service catalog (zero secrets or runtime credentials stored here). */
export const services = pgTable('services', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  system: text('system').notNull(),
  type: serviceTypeEnum('type').notNull(),
  lifecycle: serviceLifecycleEnum('lifecycle').notNull(),
  ownerTeam: text('owner_team').notNull(),
  backupOwnerTeam: text('backup_owner_team').notNull(),
  repo: text('repo').notNull(),
  environment: environmentNameEnum('environment').notNull(),
  fqdnPolicy: text('fqdn_policy').notNull(),
  readinessPath: text('readiness_path').notNull(),
  requiredConfigKeys: text('required_config_keys').array().notNull().default(sql`'{}'::text[]`),
  autoDeployDisabled: boolean('auto_deploy_disabled').notNull().default(true),
  dataSource: dataSourceEnum('data_source').notNull().default('database'),
  docsUrl: text('docs_url'),
  runbookUrl: text('runbook_url'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Immutable deployment intent with idempotency key and single-writer partial unique index. */
export const deploymentIntents = pgTable(
  'deployment_intents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    serviceId: text('service_id')
      .notNull()
      .references(() => services.id, { onDelete: 'restrict' }),
    environment: environmentNameEnum('environment').notNull(),
    repo: text('repo').notNull(),
    commitSha: text('commit_sha').notNull(),
    artifactDigest: text('artifact_digest'),
    configSchemaVersion: text('config_schema_version').notNull(),
    summary: text('summary').notNull(),
    intentSha256: text('intent_sha256').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    status: intentStatusEnum('status').notNull().default('pending_review'),
    requestedById: uuid('requested_by_id').notNull(),
    requestedByEmail: text('requested_by_email').notNull(),
    approvedById: uuid('approved_by_id'),
    approvedByEmail: text('approved_by_email'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    preflightPassedAt: timestamp('preflight_passed_at', { withTimezone: true }),
    preflightReport: jsonb('preflight_report'),
    dataSource: dataSourceEnum('data_source').notNull().default('database'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('deployment_intents_idempotency_key_uq').on(table.idempotencyKey),
    // Single active writer per (service, environment) slot — uncertain outcomes STAY locked until reconciled.
    uniqueIndex('deployment_intents_single_active_writer_uq')
      .on(table.serviceId, table.environment)
      .where(sql`${table.status} IN ('pending_review', 'approved', 'dispatching', 'unknown_reconcile')`),
    index('deployment_intents_service_env_idx').on(table.serviceId, table.environment),
  ]
);

export const approvalDecisions = pgTable(
  'approval_decisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    intentId: uuid('intent_id')
      .notNull()
      .references(() => deploymentIntents.id, { onDelete: 'restrict' }),
    reviewerId: uuid('reviewer_id').notNull(),
    reviewerEmail: text('reviewer_email').notNull(),
    decision: text('decision').notNull(),
    expectedIntentSha256: text('expected_intent_sha256').notNull(),
    rationale: text('rationale').notNull(),
    requestId: text('request_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('approval_decisions_intent_idx').on(table.intentId)]
);

/** Durable correlation records for every deployment dispatch attempt & reconciliation. */
export const deploymentExecutions = pgTable(
  'deployment_executions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    intentId: uuid('intent_id')
      .notNull()
      .references(() => deploymentIntents.id, { onDelete: 'restrict' }),
    correlationId: text('correlation_id').notNull(),
    externalDeploymentId: text('external_deployment_id'),
    executorMode: executorModeEnum('executor_mode').notNull(),
    outcome: dispatchOutcomeEnum('outcome').notNull(),
    errorCode: text('error_code'),
    errorSummary: text('error_summary'),
    reconciledAt: timestamp('reconciled_at', { withTimezone: true }),
    reconciliationNote: text('reconciliation_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('deployment_executions_correlation_id_uq').on(table.correlationId),
    index('deployment_executions_intent_idx').on(table.intentId),
  ]
);

/** Independent DNS / TLS / service identity / revision readiness evidence. */
export const readinessChecks = pgTable(
  'readiness_checks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    intentId: uuid('intent_id')
      .notNull()
      .references(() => deploymentIntents.id, { onDelete: 'restrict' }),
    classification: readinessClassificationEnum('classification').notNull(),
    targetUrl: text('target_url').notNull(),
    observedServiceId: text('observed_service_id'),
    observedRevision: text('observed_revision'),
    observedDigest: text('observed_digest'),
    httpStatus: integer('http_status'),
    tlsVerified: boolean('tls_verified').notNull().default(false),
    detail: text('detail').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('readiness_checks_intent_idx').on(table.intentId)]
);

export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    intentId: uuid('intent_id').references(() => deploymentIntents.id, { onDelete: 'set null' }),
    eventType: text('event_type').notNull(),
    actorId: uuid('actor_id'),
    actorEmail: text('actor_email'),
    requestId: text('request_id').notNull(),
    metadata: jsonb('metadata').notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('audit_events_intent_idx').on(table.intentId)]
);

/** Better Auth canonical PostgreSQL tables (matching dlsu-lscs/lscs-docs-api conventions). */
export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  token: text('token').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
});

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
