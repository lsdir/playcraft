CREATE TABLE IF NOT EXISTS "scheduled_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "code" varchar(64) NOT NULL,
  "name" varchar(128) NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "schedule_type" varchar(16) NOT NULL,
  "schedule_config" jsonb NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "last_run_at" timestamp with time zone,
  "last_status" varchar(16) DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "scheduled_jobs_code_unique" UNIQUE("code")
);

CREATE TABLE IF NOT EXISTS "scheduled_job_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "job_id" uuid NOT NULL REFERENCES "scheduled_jobs"("id") ON DELETE CASCADE,
  "job_code" varchar(64) NOT NULL,
  "trigger_type" varchar(16) NOT NULL,
  "status" varchar(16) NOT NULL,
  "worker_id" varchar(128) DEFAULT '' NOT NULL,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone,
  "duration_ms" integer,
  "summary" jsonb,
  "error_message" text DEFAULT '' NOT NULL
);

CREATE INDEX IF NOT EXISTS "scheduled_job_logs_job_id_started_at_idx"
  ON "scheduled_job_logs" ("job_id", "started_at" DESC);
CREATE INDEX IF NOT EXISTS "scheduled_job_logs_started_at_idx"
  ON "scheduled_job_logs" ("started_at" DESC);
CREATE INDEX IF NOT EXISTS "scheduled_job_logs_status_idx"
  ON "scheduled_job_logs" ("status");
