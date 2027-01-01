export const SYSTEM_ADMIN_USERNAME = "admin";

export function isSystemAdmin(username: string): boolean {
  return username === SYSTEM_ADMIN_USERNAME;
}

export type PermissionScope = "tenant" | "platform";

export interface PermissionDefinition {
  readonly code: PermissionCode;
  readonly scope: PermissionScope;
  readonly group: string;
  readonly groupLabel: string;
  readonly label: string;
  readonly description: string;
}

export const PERMISSION_CATALOG = [
  {
    code: "member:read",
    scope: "tenant",
    group: "member",
    groupLabel: "成员管理",
    label: "查看成员",
    description: "查看当前租户的成员列表与角色归属",
  },
  {
    code: "member:write",
    scope: "tenant",
    group: "member",
    groupLabel: "成员管理",
    label: "管理成员",
    description: "添加或移出当前租户成员并分配租户内角色",
  },
  {
    code: "role:read",
    scope: "tenant",
    group: "role",
    groupLabel: "角色与权限",
    label: "查看角色",
    description: "查看当前租户的角色列表与权限目录",
  },
  {
    code: "role:write",
    scope: "tenant",
    group: "role",
    groupLabel: "角色与权限",
    label: "管理角色",
    description: "在当前租户内创建、编辑、删除角色并分配权限点",
  },
  {
    code: "app_credential:read",
    scope: "tenant",
    group: "app_credential",
    groupLabel: "应用凭证",
    label: "查看应用凭证",
    description: "查看当前租户的应用凭证列表、剧本授权与调用日志",
  },
  {
    code: "app_credential:write",
    scope: "tenant",
    group: "app_credential",
    groupLabel: "应用凭证",
    label: "管理应用凭证",
    description: "创建、编辑、启停、删除应用凭证并配置剧本授权",
  },
  {
    code: "operation_log:read",
    scope: "tenant",
    group: "operation_log",
    groupLabel: "操作日志",
    label: "查看操作日志",
    description: "查看当前租户的后台操作日志与请求详情",
  },
  {
    code: "model:read",
    scope: "tenant",
    group: "model",
    groupLabel: "模型供应商",
    label: "查看模型供应商",
    description: "查看当前租户的模型供应商与模型列表",
  },
  {
    code: "model:write",
    scope: "tenant",
    group: "model",
    groupLabel: "模型供应商",
    label: "管理模型供应商",
    description: "配置模型供应商、密钥、拉取模型与测试连通性",
  },
  {
    code: "playbook:read",
    scope: "tenant",
    group: "playbook",
    groupLabel: "剧本",
    label: "查看剧本",
    description: "查看当前租户的剧本列表、详情、草稿与发布版本",
  },
  {
    code: "playbook:write",
    scope: "tenant",
    group: "playbook",
    groupLabel: "剧本",
    label: "管理剧本",
    description: "创建与编辑剧本草稿、使用 AI 生成代码、发布与回滚版本",
  },
  {
    code: "playbook_execution:read",
    scope: "tenant",
    group: "playbook",
    groupLabel: "剧本",
    label: "查看执行记录",
    description: "查看当前租户的剧本执行实例、输入输出与执行日志",
  },
  {
    code: "connector:read",
    scope: "tenant",
    group: "connector",
    groupLabel: "连接器",
    label: "查看连接器",
    description: "查看当前租户的连接器列表、详情与历史版本",
  },
  {
    code: "connector:use",
    scope: "tenant",
    group: "connector",
    groupLabel: "连接器",
    label: "使用连接器",
    description: "在剧本中引用并调用已授权的连接器",
  },
  {
    code: "connector:write",
    scope: "tenant",
    group: "connector",
    groupLabel: "连接器",
    label: "管理连接器",
    description: "创建、编辑、发布、启停、删除、授权与试运行连接器",
  },
  {
    code: "variable:read",
    scope: "tenant",
    group: "variable",
    groupLabel: "变量管理",
    label: "查看变量",
    description: "查看当前租户的应用及变量列表与说明",
  },
  {
    code: "variable:write",
    scope: "tenant",
    group: "variable",
    groupLabel: "变量管理",
    label: "管理变量",
    description: "创建、编辑与删除当前租户的应用及变量",
  },
  {
    code: "user:read",
    scope: "platform",
    group: "user",
    groupLabel: "用户管理",
    label: "查看用户",
    description: "查看平台全局用户列表与账号状态",
  },
  {
    code: "user:write",
    scope: "platform",
    group: "user",
    groupLabel: "用户管理",
    label: "管理用户",
    description: "创建与编辑全局用户、重置密码与全局启用/禁用账号",
  },
  {
    code: "tenant:read",
    scope: "platform",
    group: "tenant",
    groupLabel: "租户管理",
    label: "查看租户",
    description: "查看平台租户列表与成员归属",
  },
  {
    code: "tenant:write",
    scope: "platform",
    group: "tenant",
    groupLabel: "租户管理",
    label: "管理租户",
    description: "创建与编辑租户、启停租户并管理租户成员",
  },
  {
    code: "job:read",
    scope: "platform",
    group: "job",
    groupLabel: "定时任务",
    label: "查看定时任务",
    description: "查看定时任务配置与执行日志",
  },
  {
    code: "job:write",
    scope: "platform",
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

export const TENANT_PERMISSION_CATALOG = PERMISSION_CATALOG.filter(
  (item) => item.scope === "tenant",
);

export const TENANT_PERMISSION_CODE_SET: ReadonlySet<string> = new Set(
  TENANT_PERMISSION_CATALOG.map((item) => item.code),
);

export const USER_STATUSES = ["active", "disabled"] as const;

export type UserStatus = (typeof USER_STATUSES)[number];
