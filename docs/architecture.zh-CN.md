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
  runtime/      容器内函数执行入口
packages/
  shared/       前后端共享的 TypeScript 类型与契约
```

工程与质量工具：

- **包管理**：`pnpm`
- **类型检查**：`tsc --noEmit`
- **测试**：`Vitest`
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
- **静态检查**：**TypeScript Compiler API**（发布前校验语法与允许的 `import`）
- **容器调度**：抽象 `SandboxRuntime` 接口，一期通过 **`dockerode`** 对接
  **Docker Engine API**

### Web 控制台（`apps/web`）

- **框架与构建**：**React 19** + **Vite**（纯静态 SPA）
- **UI 组件**：**Ant Design（`antd`）** + **`@ant-design/pro-components`** +
  **`@ant-design/icons`**
- **路由**：**React Router**
- **接口与状态管理**：**TanStack Query**
- **代码与 Diff 视图**：**Monaco Editor**

### 函数运行时（`apps/runtime`）

- 函数直接在 **Node.js 24 LTS** 上运行（采用原生支持的可擦除 TypeScript 子集），
  每次执行无需编译步骤。
- 禁止在运行时安装第三方包；允许使用的第三方包由平台统一决定，并提前打入基础
  运行时容器镜像中。

## 核心边界

```text
  调用方 / Web 控制台
          │  REST/HTTP API
          ▼
  ┌────────────────────────────┐       SQL + LISTEN/NOTIFY       ┌────────────┐
  │ 控制面（Fastify）           │ ◀─────────────────────────────▶ │ PostgreSQL │
  └───────┬───────────▲────────┘                                 └────────────┘
          │ Docker API│ 回调结果（一次性 token）
          ▼           │
  ┌────────────────────────────┐       Egress Proxy（白名单）
  │ 隔离容器                    │ ──────────────────────────────▶ 外部服务
  │ (runtime.ts + function.ts) │
  └────────────────────────────┘
```

- **数据存储**：PostgreSQL 作为函数定义、版本与执行记录的唯一真相源，并通过
  `LISTEN/NOTIFY` 完成执行结束后的唤醒协作。
- **对外暴露**：控制面提供简单的 REST/HTTP API，短任务支持同步返回结果，长耗时
  任务支持异步查询获取结果。
- **隔离与执行**：每次调用使用独立的短生命周期只读容器并限制资源。容器不直连
  PostgreSQL；外部网络访问走受控的 Egress Proxy，执行结果由 `runtime.ts` 携带
  一次性 token 回调控制面提交，超时或异常退出的容器由后台 Reaper 兜底清理。
