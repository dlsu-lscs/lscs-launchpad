CREATE TYPE "public"."dispatch_outcome" AS ENUM('dispatched', 'failed', 'unknown_reconcile');--> statement-breakpoint
CREATE TYPE "public"."executor_mode" AS ENUM('fixture', 'dokploy');--> statement-breakpoint
CREATE TYPE "public"."readiness_classification" AS ENUM('verified_ready', 'wrong_identity_or_revision', 'wrong_response', 'not_ready', 'tls_invalid', 'unknown');--> statement-breakpoint
CREATE TABLE "deployment_executions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"intent_id" uuid NOT NULL,
	"correlation_id" text NOT NULL,
	"external_deployment_id" text,
	"executor_mode" "executor_mode" NOT NULL,
	"outcome" "dispatch_outcome" NOT NULL,
	"error_code" text,
	"error_summary" text,
	"reconciled_at" timestamp with time zone,
	"reconciliation_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "readiness_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"intent_id" uuid NOT NULL,
	"classification" "readiness_classification" NOT NULL,
	"target_url" text NOT NULL,
	"observed_service_id" text,
	"observed_revision" text,
	"observed_digest" text,
	"http_status" integer,
	"tls_verified" boolean DEFAULT false NOT NULL,
	"detail" text NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "deployment_intents_single_active_writer_uq";--> statement-breakpoint
ALTER TABLE "deployment_intents" ADD COLUMN "preflight_passed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "deployment_intents" ADD COLUMN "preflight_report" jsonb;--> statement-breakpoint
ALTER TABLE "deployment_executions" ADD CONSTRAINT "deployment_executions_intent_id_deployment_intents_id_fk" FOREIGN KEY ("intent_id") REFERENCES "public"."deployment_intents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "readiness_checks" ADD CONSTRAINT "readiness_checks_intent_id_deployment_intents_id_fk" FOREIGN KEY ("intent_id") REFERENCES "public"."deployment_intents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "deployment_executions_correlation_id_uq" ON "deployment_executions" USING btree ("correlation_id");--> statement-breakpoint
CREATE INDEX "deployment_executions_intent_idx" ON "deployment_executions" USING btree ("intent_id");--> statement-breakpoint
CREATE INDEX "readiness_checks_intent_idx" ON "readiness_checks" USING btree ("intent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "deployment_intents_single_active_writer_uq" ON "deployment_intents" USING btree ("service_id","environment") WHERE "deployment_intents"."status" IN ('pending_review', 'approved', 'dispatching', 'unknown_reconcile');