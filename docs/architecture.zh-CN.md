[English](architecture.md) | **简体中文**

# 架构设计

本文档记录 **Playcraft** 目前已确定的语言、仓库结构、技术栈与核心运行边界。
这是一份设计基线，尚未定案的细节暂不写入。

## 语言与仓库结构

项目全栈采用 **TypeScript**，运行在 **Node.js 24 LTS** 上，使用 **pnpm Workspace**
组织为 Monorepo：

```text
apps/
  api/          控制面服务（REST/HTTP 接口、内部回调、异步队列调度）
  web/          Web 控制台（支持路由级代码分割的纯静态 SPA）
  runtime/      隔离执行剧本/函数的运行时 Worker（BullMQ 主动拉取 + 健康探针）
  docs/         VitePress 产品与使用文档站
packages/
  shared/       前后端与工具共享的 TypeScript 类型、SSRF/沙箱常量与契约
  sdk/          面向 `/api/v1/*` 开放接口的 TypeScript 客户端（`@pc/sdk`）
  cli/          面向开发者与 AI Agent 的命令行工具（`@pc/cli`，`playcraft` 命令，支持 OAuth 2.0 PKCE）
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
- **执行运行时（`apps/api` ⇄ Redis/BullMQ ⇄ `apps/runtime`）**：`apps/api`
  以异步方式受理剧本执行（`POST /api/playbooks/:id/invoke` 返回 `202 Accepted`
  与 `executionId`，维护 7 状态生命周期：`created → pending → running →
  cancelling → succeeded | failed | cancelled`），通过 Redis/BullMQ 双下行队列
  解耦调度（`pc-runtime-playbooks` 承载顶层剧本与草稿校验，
  `pc-runtime-interactive` 承载嵌套子剧本调用与连接器测试以防止父等子容量死锁）。
  `apps/runtime` 按可配置的本地并发容量上限（默认 `20`）主动拉取任务，槽位打满时
  停止继续拉取与创建子进程，通过 Redis Pub/Sub 响应实时取消指令，定期上报节点容量
  心跳至 Redis，并通过持久化事件队列 `pc-runtime-events` 回传 `started` / `finished`
  事件供控制面幂等落库。在隔离的 Node.js 24 LTS 子进程（`executor.ts` /
  `worker.ts`）内，用户代码不接触 Redis、PostgreSQL 或对象存储，仅能通过 stdio RPC
  调用 `ctx.connector(alias).call(params)`（由父进程 `connector-executor.ts` 受控
  发起出站 HTTP 请求，Origin 锁定、`redirect: "manual"`、SSRF 拦截、上下文感知
  占位符转义），或通过带动态 TTL 无状态 HMAC 令牌的内部回调调用已绑定的子剧本
  （`ctx.playbook(alias).call(input)` → `POST /api/internal/playbooks/invoke`）
  与租户对话模型（`ctx.model("<modelId>@<providerCode>").chat(...)` →
  `POST /api/internal/playbooks/llm`），确保模型密钥不进入沙箱；子进程同时通过
  Node.js 模块解析 Hook（`sandbox-hook.ts`）强制按白名单拦截 `node:*` 联网与
  文件系统模块。控制面提供 `GET /health`（存活）与 `GET /ready`（DB + Redis 就绪）探针。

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
- 通过 `src/queue-worker.ts` 从 Redis/BullMQ 主动拉取任务，配合 `src/capacity.ts`
  管理本地并发容量与满载背压，由 `src/executor.ts` 与 `src/worker.ts` 负责隔离
  子进程执行，受控出站 HTTP 请求由 `src/connector-executor.ts` 统一处理；
  `src/server.ts` 仅暴露轻量 `GET /health` 探活与本地容量接口。
- 禁止在运行时安装第三方包；允许使用的第三方包由平台统一决定，并提前打入运行
  时镜像中。

## 核心边界

```text
  调用方 / Web 控制台
          │  REST/HTTP API（202 异步提交 + 轮询/取消）
          ▼
  ┌────────────────────────────┐               SQL               ┌────────────┐
  │ 控制面（Fastify）           │ ◀─────────────────────────────▶ │ PostgreSQL │
  └───────▲───────────┬────────┘                                 └────────────┘
          │           │  Redis / BullMQ（任务队列、结果事件、取消广播、节点心跳）
          │           ▼
          │     ┌────────────┐
          │     │   Redis    │
          │     └─────▲──────┘
          │           │  主动拉取（受 maxConcurrency 严格背压）
          │     ┌─────┴────────────────────────┐
          │     │ 执行运行时                    │
          └─────┤ (queue-worker + worker.ts)   │
  HMAC 回调     └──────────────────────────────┘
  (/api/internal/playbooks/invoke & /llm)
```

- **数据存储**：PostgreSQL 作为租户、用户、`oauth_tokens`（与 `users`/`tenants`
  直连的交互式 CLI/SDK 授权会话及滚动刷新令牌）、模型、定时任务、剧本、连接器、
  `app_credentials`（含显式白名单 `app_credential_playbooks` 与调用审计表
  `app_credential_logs`）、`agent_build_jobs`、版本、授权与执行记录（含用于外部
  应用凭证隔离的 `credential_id`）的唯一真相源。`playbooks` 与 `connectors` 均通过
  主表 `active_version_id` 指向当前激活版本（不可变版本表不设 `is_active`）。Redis
  承载分布式限流（登录与凭证级 RPS）、一次性 OAuth 2.0 PKCE 授权码（`pc:oauth:code:*`，
  5 分钟 TTL，原子 `GETDEL`）、BullMQ 定时任务调度、API-Runtime 异步解耦任务/事件
  队列、取消广播与 Runtime 节点心跳。
- **控制面领域划分**：`apps/api/src/` 按领域组织为 `auth`、`oauth`、
  `app-credential`、`external`、`operation-log`、`model`、`scheduler`、
  `playbook`、`connector`、`agent-build`、`storage` 与 `db`，HTTP 路由层
  （`src/routes/`）保持轻量。
- **对外暴露**：控制面向 Web 控制台提供 REST/HTTP 与 SSE 流式接口，并对外提供
  异步优先的标准开放接口（`GET /api/v1/whoami`、`GET /api/v1/playbooks`、
  `GET /api/v1/playbooks/:code`、`POST /api/v1/playbooks/:code/executions` 返回
  `202 Accepted`、`GET /api/v1/executions`、`GET /api/v1/executions/:id`、
  `POST /api/v1/executions/:id/cancel`，以及面向 OAuth 研发用户的
  `GET/PATCH /api/v1/playbooks/:code/draft`、`POST /api/v1/playbooks/:code/confirm`、`POST /api/v1/playbooks/:code/test`
  与 `POST /api/v1/playbooks/:code/publish`），
  由统一外部鉴权网关（`ExternalAuthGateway`）同时受理机器应用凭证（`pc_sk_*`）与
  OAuth 2.0 PKCE 用户令牌（`pc_oat_*`，实时 RBAC 与令牌权限取交集）。外部业务系统
  与 AI Agent 可通过 HTTP、`@pc/sdk` 或支持浏览器回环授权（`/oauth/authorize`）与
  `PLAYCRAFT_API_KEY` 的 `playcraft` CLI（`@pc/cli`）接入。控制面同时自托管分发
  单文件 CLI 与 Agent Skill（`/api/cli/install.sh`、`/api/cli/playcraft.mjs` 与
  `/api/cli/SKILL.md`），任意私有化或内网部署实例均支持一行命令完成客户端安装、
  默认地址写入与 Skill 安装，无需依赖外部包仓库。
- **隔离与执行**：控制面不再直接向 `apps/runtime` 推送 HTTP 请求，而是由
  `apps/runtime` 在自身容量上限内主动从 Redis/BullMQ 拉取任务，在禁用全局网络
  API 的隔离子进程（`env: {}`）中执行，仅放行已绑定的
  `ctx.connector(alias).call(params)`、`ctx.playbook(alias).call(input)` 与
  `ctx.model(ref).chat(...)` 调用，不直连 PostgreSQL 或对象存储。
