CREATE TYPE "public"."data_source" AS ENUM('synthetic_fixture', 'database', 'live_probe');--> statement-breakpoint
CREATE TYPE "public"."environment_name" AS ENUM('development', 'staging');--> statement-breakpoint
CREATE TYPE "public"."intent_status" AS ENUM('pending_review', 'approved', 'rejected', 'dispatching', 'verified_ready', 'failed', 'unknown_reconcile');--> statement-breakpoint
CREATE TYPE "public"."service_lifecycle" AS ENUM('experimental', 'production', 'deprecated', 'retired');--> statement-breakpoint
CREATE TYPE "public"."service_type" AS ENUM('service', 'website', 'worker');--> statement-breakpoint
CREATE TABLE "approval_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"intent_id" uuid NOT NULL,
	"reviewer_id" uuid NOT NULL,
	"reviewer_email" text NOT NULL,
	"decision" text NOT NULL,
	"expected_intent_sha256" text NOT NULL,
	"rationale" text NOT NULL,
	"request_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"intent_id" uuid,
	"event_type" text NOT NULL,
	"actor_id" uuid,
	"actor_email" text,
	"request_id" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deployment_intents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service_id" text NOT NULL,
	"environment" "environment_name" NOT NULL,
	"repo" text NOT NULL,
	"commit_sha" text NOT NULL,
	"artifact_digest" text,
	"config_schema_version" text NOT NULL,
	"summary" text NOT NULL,
	"intent_sha256" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"status" "intent_status" DEFAULT 'pending_review' NOT NULL,
	"requested_by_id" uuid NOT NULL,
	"requested_by_email" text NOT NULL,
	"approved_by_id" uuid,
	"approved_by_email" text,
	"approved_at" timestamp with time zone,
	"data_source" "data_source" DEFAULT 'database' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "services" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"system" text NOT NULL,
	"type" "service_type" NOT NULL,
	"lifecycle" "service_lifecycle" NOT NULL,
	"owner_team" text NOT NULL,
	"backup_owner_team" text NOT NULL,
	"repo" text NOT NULL,
	"environment" "environment_name" NOT NULL,
	"fqdn_policy" text NOT NULL,
	"readiness_path" text NOT NULL,
	"required_config_keys" text[] DEFAULT '{}'::text[] NOT NULL,
	"auto_deploy_disabled" boolean DEFAULT true NOT NULL,
	"data_source" "data_source" DEFAULT 'database' NOT NULL,
	"docs_url" text,
	"runbook_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "approval_decisions" ADD CONSTRAINT "approval_decisions_intent_id_deployment_intents_id_fk" FOREIGN KEY ("intent_id") REFERENCES "public"."deployment_intents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_intent_id_deployment_intents_id_fk" FOREIGN KEY ("intent_id") REFERENCES "public"."deployment_intents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deployment_intents" ADD CONSTRAINT "deployment_intents_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_decisions_intent_idx" ON "approval_decisions" USING btree ("intent_id");--> statement-breakpoint
CREATE INDEX "audit_events_intent_idx" ON "audit_events" USING btree ("intent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "deployment_intents_idempotency_key_uq" ON "deployment_intents" USING btree ("idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "deployment_intents_single_active_writer_uq" ON "deployment_intents" USING btree ("service_id","environment") WHERE "deployment_intents"."status" IN ('pending_review', 'approved', 'dispatching');--> statement-breakpoint
CREATE INDEX "deployment_intents_service_env_idx" ON "deployment_intents" USING btree ("service_id","environment");