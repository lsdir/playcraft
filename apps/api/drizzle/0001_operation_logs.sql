CREATE TABLE IF NOT EXISTS "operation_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "action" varchar(64) NOT NULL,
  "user_id" uuid,
  "username" varchar(64) DEFAULT '' NOT NULL,
  "method" varchar(16) NOT NULL,
  "path" varchar(512) NOT NULL,
  "status_code" integer NOT NULL,
  "outcome" varchar(16) NOT NULL,
  "error_code" varchar(64) DEFAULT '' NOT NULL,
  "duration_ms" integer NOT NULL,
  "ip" varchar(64) DEFAULT '' NOT NULL,
  "user_agent" text DEFAULT '' NOT NULL,
  "request_body" jsonb,
  "response_body" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "operation_logs_created_at_idx" ON "operation_logs" ("created_at" DESC);
CREATE INDEX IF NOT EXISTS "operation_logs_action_idx" ON "operation_logs" ("action");
CREATE INDEX IF NOT EXISTS "operation_logs_username_idx" ON "operation_logs" ("username");
CREATE INDEX IF NOT EXISTS "operation_logs_outcome_idx" ON "operation_logs" ("outcome");
