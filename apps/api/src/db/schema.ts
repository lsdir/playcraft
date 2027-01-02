import type {
  AgentBuildJobStatus,
  AgentBuildStage,
  AgentBuildTargetType,
  AgentMessageMetadata,
  AgentMessageRole,
  AppCredentialLogOutcome,
  AppCredentialStatus,
  ClarifyRoundRecord,
  ConnectorConfig,
  ConnectorGrantSubjectType,
  ConnectorSchemas,
  ConnectorStatus,
  ConnectorType,
  JobRunStatus,
  JobTriggerType,
  ModelDefinition,
  ModelProtocol,
  ModelRef,
  OperationLogOutcome,
  PermissionCode,
  PlaybookDesign,
  PlaybookDevelop,
  PlaybookExecutionLog,
  PlaybookExecutorInfo,
  PlaybookIcon,
  PlaybookScheduleLastStatus,
  PlaybookStagesMap,
  PlaybookStatus,
  PlaybookTriggerType,
  PlaybookVersionStatus,
  ScheduleConfig,
  ScheduleType,
  TenantStatus,
  UserStatus,
} from "@pc/shared";
import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const tenants = pgTable("tenants", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: varchar("code", { length: 64 }).notNull().unique(),
  name: varchar("name", { length: 128 }).notNull(),
  status: varchar("status", { length: 16 })
    .$type<TenantStatus>()
    .notNull()
    .default("active"),
  description: text("description").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  username: varchar("username", { length: 64 }).notNull().unique(),
  nickName: varchar("nick_name", { length: 128 }).notNull().default(""),
  email: varchar("email", { length: 255 }).notNull().default(""),
  avatar: text("avatar").notNull().default(""),
  passwordHash: text("password_hash").notNull(),
  status: varchar("status", { length: 16 })
    .$type<UserStatus>()
    .notNull()
    .default("active"),
  resetPassword: boolean("reset_password").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const tenantMembers = pgTable(
  "tenant_members",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.userId] }),
    index("tenant_members_user_id_idx").on(table.userId),
  ],
);

export const roles = pgTable(
  "roles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    code: varchar("code", { length: 64 }).notNull(),
    description: text("description").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("roles_tenant_id_code_unique").on(table.tenantId, table.code),
    index("roles_tenant_id_idx").on(table.tenantId),
  ],
);

export const permissions = pgTable("permissions", {
  code: varchar("code", { length: 64 }).primaryKey(),
  description: text("description").notNull().default(""),
});

export const userRoles = pgTable(
  "user_roles",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.roleId] })],
);

export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    permissionCode: varchar("permission_code", { length: 64 })
      .notNull()
      .references(() => permissions.code, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.roleId, table.permissionCode] })],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tenantId: uuid("tenant_id").references(() => tenants.id, {
      onDelete: "set null",
    }),
    tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("sessions_user_id_idx").on(table.userId),
    index("sessions_tenant_id_idx").on(table.tenantId),
    index("sessions_expires_at_idx").on(table.expiresAt),
  ],
);

export const operationLogs = pgTable(
  "operation_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").references(() => tenants.id, {
      onDelete: "set null",
    }),
    action: varchar("action", { length: 64 }).notNull(),
    userId: uuid("user_id"),
    username: varchar("username", { length: 64 }).notNull().default(""),
    method: varchar("method", { length: 16 }).notNull(),
    path: varchar("path", { length: 512 }).notNull(),
    statusCode: integer("status_code").notNull(),
    outcome: varchar("outcome", { length: 16 })
      .$type<OperationLogOutcome>()
      .notNull(),
    errorCode: varchar("error_code", { length: 64 }).notNull().default(""),
    durationMs: integer("duration_ms").notNull(),
    ip: varchar("ip", { length: 64 }).notNull().default(""),
    userAgent: text("user_agent").notNull().default(""),
    requestBody: jsonb("request_body"),
    responseBody: jsonb("response_body"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("operation_logs_tenant_id_created_at_idx").on(
      table.tenantId,
      table.createdAt,
    ),
    index("operation_logs_created_at_idx").on(table.createdAt),
    index("operation_logs_action_idx").on(table.action),
    index("operation_logs_username_idx").on(table.username),
    index("operation_logs_outcome_idx").on(table.outcome),
  ],
);

export const scheduledJobs = pgTable("scheduled_jobs", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: varchar("code", { length: 64 }).notNull().unique(),
  name: varchar("name", { length: 128 }).notNull(),
  description: text("description").notNull().default(""),
  scheduleType: varchar("schedule_type", { length: 16 })
    .$type<ScheduleType>()
    .notNull(),
  scheduleConfig: jsonb("schedule_config").$type<ScheduleConfig>().notNull(),
  enabled: boolean("enabled").notNull().default(true),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastStatus: varchar("last_status", { length: 16 })
    .$type<JobRunStatus | "">()
    .notNull()
    .default(""),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const scheduledJobLogs = pgTable(
  "scheduled_job_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => scheduledJobs.id, { onDelete: "cascade" }),
    jobCode: varchar("job_code", { length: 64 }).notNull(),
    triggerType: varchar("trigger_type", { length: 16 })
      .$type<JobTriggerType>()
      .notNull(),
    status: varchar("status", { length: 16 }).$type<JobRunStatus>().notNull(),
    workerId: varchar("worker_id", { length: 128 }).notNull().default(""),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    summary: jsonb("summary"),
    errorMessage: text("error_message").notNull().default(""),
  },
  (table) => [
    index("scheduled_job_logs_job_id_started_at_idx").on(
      table.jobId,
      table.startedAt,
    ),
    index("scheduled_job_logs_started_at_idx").on(table.startedAt),
    index("scheduled_job_logs_status_idx").on(table.status),
  ],
);

export const modelProviders = pgTable(
  "model_providers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    code: varchar("code", { length: 64 }).notNull(),
    name: varchar("name", { length: 128 }).notNull(),
    protocol: varchar("protocol", { length: 32 })
      .$type<ModelProtocol>()
      .notNull(),
    baseUrl: varchar("base_url", { length: 512 }).notNull(),
    apiKeyEncrypted: text("api_key_encrypted").notNull().default(""),
    apiKeyMasked: varchar("api_key_masked", { length: 64 })
      .notNull()
      .default(""),
    models: jsonb("models").$type<ModelDefinition[]>().notNull().default([]),
    enabled: boolean("enabled").notNull().default(true),
    description: text("description").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("model_providers_tenant_id_name_unique").on(
      table.tenantId,
      table.name,
    ),
    uniqueIndex("model_providers_tenant_id_code_unique").on(
      table.tenantId,
      table.code,
    ),
    index("model_providers_tenant_id_idx").on(table.tenantId),
  ],
);

export const playbooks = pgTable(
  "playbooks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    code: varchar("code", { length: 64 }).notNull(),
    name: varchar("name", { length: 128 }).notNull(),
    description: text("description").notNull().default(""),
    icon: jsonb("icon").$type<PlaybookIcon | null>(),
    status: varchar("status", { length: 16 })
      .$type<PlaybookStatus>()
      .notNull()
      .default("draft"),
    activeVersionId: uuid("active_version_id").references(
      (): AnyPgColumn => playbookVersions.id,
      { onDelete: "set null" },
    ),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    updatedBy: varchar("updated_by", { length: 64 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("playbooks_tenant_id_code_unique").on(
      table.tenantId,
      table.code,
    ),
    index("playbooks_tenant_id_status_updated_at_idx").on(
      table.tenantId,
      table.status,
      table.updatedAt,
    ),
  ],
);

export const playbookVersions = pgTable(
  "playbook_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    playbookId: uuid("playbook_id")
      .notNull()
      .references(() => playbooks.id, { onDelete: "cascade" }),
    status: varchar("status", { length: 16 })
      .$type<PlaybookVersionStatus>()
      .notNull()
      .default("draft"),
    version: integer("version"),
    requirements: text("requirements").notNull().default(""),
    design: jsonb("design").$type<PlaybookDesign>().notNull(),
    develop: jsonb("develop").$type<PlaybookDevelop>().notNull(),
    // Stored as raw JSON text so valid RFC 8259 sequences like \u0000 never hit jsonb limits
    test: text("test").notNull().default('{"cases":[],"report":null}'),
    stages: jsonb("stages").$type<PlaybookStagesMap>().notNull(),
    changelog: text("changelog").notNull().default(""),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    updatedBy: varchar("updated_by", { length: 64 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("playbook_versions_playbook_id_version_unique").on(
      table.playbookId,
      table.version,
    ),
    index("playbook_versions_tenant_id_playbook_id_idx").on(
      table.tenantId,
      table.playbookId,
    ),
    index("playbook_versions_playbook_id_status_idx").on(
      table.playbookId,
      table.status,
    ),
  ],
);

export const playbookInvocations = pgTable(
  "playbook_invocations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    traceId: varchar("trace_id", { length: 64 }).notNull(),
    parentExecutionId: uuid("parent_execution_id"),
    playbookId: uuid("playbook_id")
      .notNull()
      .references(() => playbooks.id, { onDelete: "cascade" }),
    versionId: uuid("version_id").references(() => playbookVersions.id, {
      onDelete: "set null",
    }),
    source: varchar("source", { length: 16 }).notNull().default("test_run"),
    status: varchar("status", { length: 16 }).notNull().default("created"),
    errorCode: varchar("error_code", { length: 32 }),
    errorMessage: text("error_message").notNull().default(""),
    input: jsonb("input").$type<Record<string, unknown> | null>(),
    output: jsonb("output").$type<Record<string, unknown> | null>(),
    logs: jsonb("logs").$type<PlaybookExecutionLog[]>().notNull().default([]),
    executor: jsonb("executor").$type<PlaybookExecutorInfo | null>(),
    durationMs: integer("duration_ms"),
    credentialId: uuid("credential_id").references(
      (): AnyPgColumn => appCredentials.id,
      { onDelete: "set null" },
    ),
    triggerType: varchar("trigger_type", {
      length: 32,
    }).$type<PlaybookTriggerType>(),
    triggerId: uuid("trigger_id"),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    index("playbook_invocations_tenant_created_idx").on(
      table.tenantId,
      table.createdAt,
    ),
    index("playbook_invocations_tenant_playbook_created_idx").on(
      table.tenantId,
      table.playbookId,
      table.createdAt,
    ),
    index("playbook_invocations_tenant_trace_idx").on(
      table.tenantId,
      table.traceId,
      table.createdAt,
    ),
    index("playbook_invocations_tenant_status_idx").on(
      table.tenantId,
      table.status,
      table.createdAt,
    ),
    index("playbook_invocations_tenant_credential_idx").on(
      table.tenantId,
      table.credentialId,
      table.createdAt,
    ),
    index("playbook_invocations_tenant_trigger_created_idx").on(
      table.tenantId,
      table.triggerType,
      table.triggerId,
      table.createdAt,
    ),
  ],
);

export const playbookSchedules = pgTable(
  "playbook_schedules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    playbookId: uuid("playbook_id")
      .notNull()
      .references(() => playbooks.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 128 }).notNull(),
    description: varchar("description", { length: 500 }).notNull().default(""),
    scheduleType: varchar("schedule_type", { length: 16 })
      .$type<ScheduleType>()
      .notNull(),
    scheduleConfig: jsonb("schedule_config").$type<ScheduleConfig>().notNull(),
    input: jsonb("input")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    enabled: boolean("enabled").notNull().default(true),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    lastExecutionId: uuid("last_execution_id"),
    lastStatus: varchar("last_status", { length: 16 })
      .$type<PlaybookScheduleLastStatus | "">()
      .notNull()
      .default(""),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    updatedBy: varchar("updated_by", { length: 64 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("playbook_schedules_tenant_updated_idx").on(
      table.tenantId,
      table.updatedAt,
    ),
    index("playbook_schedules_tenant_playbook_idx").on(
      table.tenantId,
      table.playbookId,
    ),
    index("playbook_schedules_enabled_idx").on(table.enabled),
  ],
);

export const agentMessages = pgTable(
  "agent_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    targetType: varchar("target_type", { length: 32 }).notNull(),
    targetId: uuid("target_id").notNull(),
    scope: varchar("scope", { length: 32 }).notNull(),
    role: varchar("role", { length: 16 }).$type<AgentMessageRole>().notNull(),
    content: text("content").notNull(),
    metadata: jsonb("metadata").$type<AgentMessageMetadata | null>(),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("agent_messages_lookup_idx").on(
      table.tenantId,
      table.targetType,
      table.targetId,
      table.scope,
      table.createdAt,
    ),
  ],
);

export const agentSummaries = pgTable(
  "agent_summaries",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    targetType: varchar("target_type", { length: 32 }).notNull(),
    targetId: uuid("target_id").notNull(),
    scope: varchar("scope", { length: 32 }).notNull(),
    summary: text("summary").notNull(),
    coveredUntilId: uuid("covered_until_id").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      columns: [table.tenantId, table.targetType, table.targetId, table.scope],
    }),
  ],
);

export const connectors = pgTable(
  "connectors",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    code: varchar("code", { length: 64 }).notNull(),
    name: varchar("name", { length: 128 }).notNull(),
    description: text("description").notNull().default(""),
    icon: jsonb("icon").$type<PlaybookIcon | null>(),
    type: varchar("type", { length: 32 }).$type<ConnectorType>().notNull(),
    status: varchar("status", { length: 16 })
      .$type<ConnectorStatus>()
      .notNull()
      .default("draft"),
    activeVersionId: uuid("active_version_id").references(
      (): AnyPgColumn => connectorVersions.id,
      { onDelete: "set null" },
    ),
    // Stored as raw JSON text so valid RFC 8259 sequences like \u0000 never hit jsonb limits
    draft: text("draft"),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    updatedBy: varchar("updated_by", { length: 64 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("connectors_tenant_id_code_unique").on(
      table.tenantId,
      table.code,
    ),
    index("connectors_tenant_id_type_status_updated_at_idx").on(
      table.tenantId,
      table.type,
      table.status,
      table.updatedAt,
    ),
  ],
);

export const connectorVersions = pgTable(
  "connector_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    connectorId: uuid("connector_id")
      .notNull()
      .references(() => connectors.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    config: jsonb("config").$type<ConnectorConfig>().notNull(),
    schemas: jsonb("schemas").$type<ConnectorSchemas>().notNull(),
    changelog: text("changelog").notNull().default(""),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("connector_versions_connector_id_version_unique").on(
      table.connectorId,
      table.version,
    ),
    index("connector_versions_tenant_id_connector_id_idx").on(
      table.tenantId,
      table.connectorId,
    ),
  ],
);

export const connectorGrants = pgTable(
  "connector_grants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    connectorId: uuid("connector_id")
      .notNull()
      .references(() => connectors.id, { onDelete: "cascade" }),
    subjectType: varchar("subject_type", { length: 16 })
      .$type<ConnectorGrantSubjectType>()
      .notNull(),
    subjectId: uuid("subject_id").notNull(),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("connector_grants_unique").on(
      table.connectorId,
      table.subjectType,
      table.subjectId,
    ),
    index("connector_grants_tenant_subject_idx").on(
      table.tenantId,
      table.subjectType,
      table.subjectId,
    ),
  ],
);

export const agentBuildJobs = pgTable(
  "agent_build_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    targetType: varchar("target_type", { length: 16 })
      .$type<AgentBuildTargetType>()
      .notNull(),
    targetId: uuid("target_id").notNull(),
    status: varchar("status", { length: 16 })
      .$type<AgentBuildJobStatus>()
      .notNull()
      .default("queued"),
    stages: jsonb("stages").$type<AgentBuildStage[]>().notNull().default([]),
    clarifications: jsonb("clarifications")
      .$type<ClarifyRoundRecord[]>()
      .notNull()
      .default([]),
    model: jsonb("model").$type<ModelRef | null>(),
    errorMessage: text("error_message"),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    index("agent_build_jobs_tenant_target_created_idx").on(
      table.tenantId,
      table.targetType,
      table.targetId,
      table.createdAt,
    ),
    index("agent_build_jobs_tenant_status_idx").on(
      table.tenantId,
      table.status,
    ),
  ],
);

export const appCredentials = pgTable(
  "app_credentials",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 128 }).notNull(),
    description: text("description").notNull().default(""),
    keyHash: varchar("key_hash", { length: 64 }).notNull(),
    rpsLimit: integer("rps_limit"),
    status: varchar("status", { length: 16 })
      .$type<AppCredentialStatus>()
      .notNull()
      .default("active"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    updatedBy: varchar("updated_by", { length: 64 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("app_credentials_tenant_id_name_unique").on(
      table.tenantId,
      table.name,
    ),
    uniqueIndex("app_credentials_key_hash_unique").on(table.keyHash),
    index("app_credentials_tenant_id_updated_at_idx").on(
      table.tenantId,
      table.updatedAt,
    ),
  ],
);

export const appCredentialPlaybooks = pgTable(
  "app_credential_playbooks",
  {
    credentialId: uuid("credential_id")
      .notNull()
      .references(() => appCredentials.id, { onDelete: "cascade" }),
    playbookId: uuid("playbook_id")
      .notNull()
      .references(() => playbooks.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.credentialId, table.playbookId] }),
    index("app_credential_playbooks_playbook_id_idx").on(table.playbookId),
  ],
);

export const appCredentialLogs = pgTable(
  "app_credential_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    credentialId: uuid("credential_id").references(() => appCredentials.id, {
      onDelete: "set null",
    }),
    credentialName: varchar("credential_name", { length: 128 })
      .notNull()
      .default(""),
    method: varchar("method", { length: 16 }).notNull(),
    path: varchar("path", { length: 512 }).notNull(),
    playbookCode: varchar("playbook_code", { length: 64 })
      .notNull()
      .default(""),
    statusCode: integer("status_code").notNull(),
    outcome: varchar("outcome", { length: 16 })
      .$type<AppCredentialLogOutcome>()
      .notNull(),
    errorCode: varchar("error_code", { length: 64 }).notNull().default(""),
    traceId: varchar("trace_id", { length: 64 }).notNull().default(""),
    ip: varchar("ip", { length: 64 }).notNull().default(""),
    durationMs: integer("duration_ms").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("app_credential_logs_tenant_cred_created_idx").on(
      table.tenantId,
      table.credentialId,
      table.createdAt,
    ),
    index("app_credential_logs_tenant_created_idx").on(
      table.tenantId,
      table.createdAt,
    ),
    index("app_credential_logs_created_at_idx").on(table.createdAt),
  ],
);

export const oauthTokens = pgTable(
  "oauth_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: varchar("client_id", { length: 64 }).notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    permissions: jsonb("permissions")
      .$type<PermissionCode[]>()
      .notNull()
      .default([]),
    accessTokenHash: varchar("access_token_hash", { length: 64 }).notNull(),
    refreshTokenHash: varchar("refresh_token_hash", { length: 64 }).notNull(),
    accessExpiresAt: timestamp("access_expires_at", {
      withTimezone: true,
    }).notNull(),
    refreshExpiresAt: timestamp("refresh_expires_at", {
      withTimezone: true,
    }).notNull(),
    deviceLabel: varchar("device_label", { length: 128 }).notNull().default(""),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("oauth_tokens_access_token_hash_unique").on(
      table.accessTokenHash,
    ),
    uniqueIndex("oauth_tokens_refresh_token_hash_unique").on(
      table.refreshTokenHash,
    ),
    index("oauth_tokens_user_revoked_idx").on(table.userId, table.revokedAt),
    index("oauth_tokens_refresh_expires_idx").on(table.refreshExpiresAt),
  ],
);

export const variableApps = pgTable(
  "variable_apps",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    code: varchar("code", { length: 64 }).notNull(),
    name: varchar("name", { length: 128 }).notNull(),
    description: varchar("description", { length: 500 }).notNull().default(""),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    updatedBy: varchar("updated_by", { length: 64 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("variable_apps_tenant_code_unique").on(
      table.tenantId,
      table.code,
    ),
    index("variable_apps_tenant_updated_idx").on(
      table.tenantId,
      table.updatedAt,
    ),
  ],
);

export const variables = pgTable(
  "variables",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    appId: uuid("app_id")
      .notNull()
      .references(() => variableApps.id, { onDelete: "cascade" }),
    key: varchar("key", { length: 64 }).notNull(),
    encrypted: boolean("encrypted").notNull().default(false),
    value: text("value").notNull().default(""),
    description: varchar("description", { length: 500 }).notNull().default(""),
    createdBy: varchar("created_by", { length: 64 }).notNull().default(""),
    updatedBy: varchar("updated_by", { length: 64 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("variables_app_key_unique").on(table.appId, table.key),
    index("variables_tenant_app_idx").on(table.tenantId, table.appId),
  ],
);
