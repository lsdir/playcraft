import type {
  JobRunStatus,
  JobTriggerType,
  ModelDefinition,
  ModelProtocol,
  OperationLogOutcome,
  ScheduleConfig,
  ScheduleType,
  TenantStatus,
  UserStatus,
} from "@af/shared";
import {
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
    index("model_providers_tenant_id_idx").on(table.tenantId),
  ],
);
