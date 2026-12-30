[English](architecture.md) | **简体中文**

# 架构设计

本文档记录 **Playcraft** 目前已确定的语言、仓库结构、技术栈与核心运行边界。
这是一份设计基线，尚未定案的细节暂不写入。

## 语言与仓库结构

项目全栈采用 **TypeScript**，运行在 **Node.js 24 LTS** 上，使用 **pnpm Workspace**
组织为 Monorepo：

```text
apps/
  api/          控制面服务（REST/HTTP 接口、内部回调、容器调度）
  web/          Web 控制台（纯静态 SPA）
  runtime/      隔离执行剧本/函数的运行时服务（Node.js HTTP 服务 + worker）
packages/
  shared/       前后端共享的 TypeScript 类型与契约
e2e/            Playwright 端到端测试、本地 Mock 上游服务与辅助脚本
```

工程与质量工具：

- **包管理**：`pnpm`
- **类型检查**：`tsc --noEmit`
- **测试**：`Vitest`（单元与路由集成测试）、`Playwright`（`@playwright/test`，Chromium 浏览器 E2E 测试）
- **代码规范与格式化**：`Biome`

## 技术栈

### 控制面（`apps/api`）

- **HTTP 框架**：**Fastify**（配合 **`@fastify/cookie`** 处理 HttpOnly 会话
  Cookie，**`@fastify/multipart`** 处理文件上传）
- **数据库**：**PostgreSQL**，通过 **`pg`（`node-postgres`）** + **Drizzle ORM**
  访问
- **共享短态存储**：**Redis**，通过 **`ioredis`** 接入（承载多实例共享限流、
  任务队列协调及分布式短态协作）
- **分布式定时调度**：基于 Redis 的 **BullMQ**，通过抽象 `JobScheduler` 接口实现
  去中心化的 Cron、固定间隔、一次性延时与手动触发任务，并以 PostgreSQL
  （`scheduled_jobs` / `scheduled_job_logs`）作为任务定义与执行历史的持久真相源
- **对象存储**：S3 兼容协议（本地开发与自托管默认采用 Apache 2.0 的
  **RustFS**），通过抽象 `ObjectStorage` 接口与 **`@aws-sdk/client-s3`** 接入
- **图像处理**：**`sharp`**（在写入对象存储前对用户头像等上传图片进行方向纠正、
  剥离 EXIF、降分辨率缩放与重编码压缩）
- **Schema 校验**：**Ajv**（校验函数输入与输出的 JSON Schema）
- **AI 调用与编排**：**Vercel AI SDK（`ai`）** 配合 **`@ai-sdk/openai`** / **`@ai-sdk/anthropic`** / **`@ai-sdk/google`** 与 **`zod`**（全部运行在服务端，按请求动态注入租户解密后的 API Key，统一承载多协议调用、结构化输出、流式 SSE 与可控的验证-修复 Loop）
- **静态检查**：**TypeScript Compiler API**（发布前校验语法、允许的 `import` 与
  `no-direct-network` 规则，阻断直接调用 `fetch` / `WebSocket` /
  `XMLHttpRequest` / `EventSource` / `process.getBuiltinModule`）
- **执行运行时（`apps/api` → `apps/runtime`）**：`apps/runtime` 提供 HTTP 执行
  服务（`GET /health`、`POST /invoke`、`POST /connector-test`，支持可选
  `x-runtime-token` 校验），在 Node.js 24 LTS 中通过 `executor.ts` /
  `worker.ts` 隔离执行调用。剧本 Worker 仅能通过 stdio RPC 调用
  `ctx.connector(alias).call(params)`（由父进程 `connector-executor.ts` 受控发起
  出站 HTTP 请求，Origin 锁定、`redirect: "manual"`、SSRF 拦截、上下文感知占位符
  转义），或通过带无状态 HMAC 短期令牌的内部回调调用已绑定的子剧本
  （`ctx.playbook(alias).call(input)` → `POST /api/internal/playbooks/invoke`）
  与租户对话模型（`ctx.model("<modelId>@<providerCode>").chat(...)` →
  `POST /api/internal/playbooks/llm`），确保模型密钥不进入沙箱。控制面同时保留
  **`dockerode`** 依赖用于 Docker Engine API 容器编排。

### Web 控制台（`apps/web`）

- **框架与构建**：**React 19** + **Vite**（纯静态 SPA）
- **UI 组件**：**Ant Design（`antd`）** + **`@ant-design/pro-components`** +
  **`@ant-design/icons`**
- **路由**：**React Router**
- **接口与状态管理**：**TanStack Query**
- **代码与 Diff 视图**：**Monaco Editor**

### 执行运行时（`apps/runtime`）

- 运行在 **Node.js 24 LTS** 上，采用原生支持的可擦除 TypeScript 子集，每次执行
  无需编译步骤。
- 通过 HTTP 服务（`src/server.ts`）暴露 `GET /health`、`POST /invoke` 与
  `POST /connector-test` 接口，由 `src/executor.ts` 与 `src/worker.ts` 负责隔离
  执行，受控出站 HTTP 请求由 `src/connector-executor.ts` 统一处理。
- 禁止在运行时安装第三方包；允许使用的第三方包由平台统一决定，并提前打入运行
  时镜像中。

## 核心边界

```text
  调用方 / Web 控制台
          │  REST/HTTP API
          ▼
  ┌────────────────────────────┐       SQL + LISTEN/NOTIFY       ┌────────────┐
  │ 控制面（Fastify）           │ ◀─────────────────────────────▶ │ PostgreSQL │
  └───────┬───────────┬────────┘                                 └────────────┘
          │           │  Redis / BullMQ                          ┌────────────┐
          │           └────────────────────────────────────────▶ │   Redis    │
          │ HTTP /invoke (x-runtime-token)                       └────────────┘
          ▼
  ┌────────────────────────────┐
  │ 执行运行时                  │
  │ (server.ts + worker.ts)    │
  └────────────────────────────┘
```

- **数据存储**：PostgreSQL 作为租户、用户、模型、定时任务、剧本、连接器、
  `app_credentials`（含显式白名单 `app_credential_playbooks` 与调用审计表
  `app_credential_logs`）、`agent_build_jobs`、版本、授权与执行记录的唯一真相源，
  并通过 `LISTEN/NOTIFY` 完成通知协作。`playbooks` 与 `connectors` 均通过主表
  `active_version_id` 指向当前激活版本（不可变版本表不设 `is_active`）。Redis
  承载分布式限流（登录与凭证级 RPS）、BullMQ 定时任务调度与共享短态。
- **控制面领域划分**：`apps/api/src/` 按领域组织为 `auth`、`app-credential`、
  `operation-log`、`model`、`scheduler`、`playbook`、`connector`、`agent-build`、
  `storage` 与 `db`，HTTP 路由层（`src/routes/`）保持轻量。
- **对外暴露**：控制面向 Web 控制台提供 REST/HTTP 与 SSE 流式接口，并向外部
  Agent 与集成方提供基于 Bearer API Key 鉴权的剧本调用接口
  （`POST /api/v1/playbooks/:code/invoke`）。
- **隔离与执行**：调用由控制面转发至 `apps/runtime`（`POST /invoke` 与
  `POST /connector-test`），在禁用全局网络 API 的隔离 worker 中执行，仅放行已
  绑定的 `ctx.connector(alias).call(params)`、`ctx.playbook(alias).call(input)`
  与 `ctx.model(ref).chat(...)` 调用，不直连 PostgreSQL 或对象存储。
