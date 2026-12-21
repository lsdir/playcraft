[English](local-development.md) | **简体中文**

# 本地开发指南

## 环境要求

- **Node.js** `>= 24.5.0`（LTS；`@pc/api` 的 `--use-env-proxy` 启动参数需要）
- **pnpm**（`10.x`）
- **Docker** 与 **Docker Compose**

## 1. 安装依赖并构建共享包

```bash
pnpm install
pnpm --filter @pc/shared build
```

`apps/api` 直接运行在 Node.js 24 上，启动前需先将 `@pc/shared` 编译到 `dist/`；后续修改 `packages/shared/src/` 后也需重新构建一次。

## 2. 启动本地基础设施

```bash
docker compose up -d
```

将启动以下服务：

- **PostgreSQL 17**：`localhost:5432`
- **Redis 7**：`localhost:6379`
- **RustFS**：`localhost:9000`（S3 API）与 `localhost:9001`（Web 控制台）

当 `NODE_ENV` 不为 `production` 时，`apps/api` 会自动采用与 `docker-compose.yml`、`.env.example` 一致的本地开发默认配置。如需自定义，可复制 `.env.example` 为 `.env`。

## 3. 执行数据库迁移

```bash
pnpm --filter @pc/api db:migrate
```

## 4. 启动前后端开发服务

```bash
# 终端 1：Fastify 控制面（http://localhost:3000）
pnpm dev:api

# 终端 2：隔离执行运行时沙箱（http://localhost:4100）
pnpm dev:runtime

# 终端 3：Vite Web 控制台（http://localhost:5173，自动代理 /api -> :3000）
pnpm dev:web

# 终端 3：隔离执行运行时（apps/runtime）
pnpm --filter @pc/runtime dev
```

首次启动时，`apps/api` 会自动初始化内置超级管理员账号 `admin`（初始密码 `admin123`），首次登录后需按提示强制修改密码。

## 5. 全仓校验

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```
