export const SYSTEM_ADMIN_USERNAME = "admin";

export function isSystemAdmin(username: string): boolean {
  return username === SYSTEM_ADMIN_USERNAME;
}

export interface PermissionDefinition {
  readonly code: PermissionCode;
  readonly group: string;
  readonly groupLabel: string;
  readonly label: string;
  readonly description: string;
}

export const PERMISSION_CATALOG = [
  {
    code: "user:read",
    group: "user",
    groupLabel: "用户管理",
    label: "查看用户",
    description: "查看用户列表、状态与角色归属",
  },
  {
    code: "user:write",
    group: "user",
    groupLabel: "用户管理",
    label: "管理用户",
    description: "创建与编辑用户、启用/禁用账号、重置密码与分配角色",
  },
  {
    code: "role:read",
    group: "role",
    groupLabel: "角色与权限",
    label: "查看角色",
    description: "查看角色列表与系统权限目录",
  },
  {
    code: "role:write",
    group: "role",
    groupLabel: "角色与权限",
    label: "管理角色",
    description: "创建、编辑、删除角色并分配权限点",
  },
  {
    code: "operation_log:read",
    group: "operation_log",
    groupLabel: "操作日志",
    label: "查看操作日志",
    description: "查看后台操作日志与请求详情",
  },
  {
    code: "job:read",
    group: "job",
    groupLabel: "定时任务",
    label: "查看定时任务",
    description: "查看定时任务配置与执行日志",
  },
  {
    code: "job:write",
    group: "job",
    groupLabel: "定时任务",
    label: "管理定时任务",
    description: "编辑调度配置、启停任务与手动触发执行",
  },
] as const;

export type PermissionCode = (typeof PERMISSION_CATALOG)[number]["code"];

export const PERMISSION_CODE_SET: ReadonlySet<string> = new Set(
  PERMISSION_CATALOG.map((item) => item.code),
);

export const USER_STATUSES = ["active", "disabled"] as const;

export type UserStatus = (typeof USER_STATUSES)[number];
