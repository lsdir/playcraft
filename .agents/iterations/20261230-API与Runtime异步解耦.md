# Iteration: API与Runtime异步解耦

## Summary

- **Background** — 剧本执行此前采用控制面 API 同步阻塞等待并主动 HTTP 推送调用 Runtime（`POST /invoke` / `POST /connector-test`）的模式，存在长程剧本易超时阻塞、高并发缺少削峰背压易压垮 Runtime 及无法透明水平扩容的问题。
- **Purpose** — 将剧本执行 API 改造为异步提交模式，引入基于现有 Redis/BullMQ 的推改拉异步链路彻底解耦 API 与 Runtime，并在 Runtime 侧实现可配置的最大并发容量管理与背压机制。
- **Solved** — 落地 7 状态异步执行生命周期（`created` → `pending` → `running` → `cancelling` → `succeeded` / `failed` / `cancelled`，超时归为 `failed` + `errorCode: "TIMEOUT"`）与数据库迁移 `0016`（`started_at` 列与状态索引）；实现 `BullMqPlaybookRunner` 双下行队列（`pc-runtime-playbooks` + `pc-runtime-interactive` 防父等子死锁）、持久化上行事件队列（`pc-runtime-events`）、Redis Pub/Sub 实时取消广播与节点心跳聚合健康检查；移除旧 `HttpPlaybookRunner` 与 Runtime 的 `POST /invoke` / `POST /connector-test` 推接口；落地 `RuntimeCapacityManager` 与 `RuntimeQueueWorker`（默认并发上限 `20`，满载停止拉取、空位恢复、优雅停机、解除 `120s` 超时硬上限并动态延长回调 Token TTL）；改造 `POST /api/playbooks/:id/invoke` 返回 `202 Accepted` 并补齐查询/取消接口及归属/写权限控制；适配 Web 控制台试运行异步轮询/取消、执行记录 7 状态与「更多」下拉确认取消交互；同步更新中英文架构文档、`AGENTS.md` 与 Playwright E2E 套件。
- **Approach** — 复用项目既有 Redis + BullMQ 栈（零新增外部中间件）；采用主队列 + 交互/子调用队列双池隔离彻底规避顶层满载时的剧本互调死锁；上行采用持久化 BullMQ 事件队列配合 PostgreSQL 条件状态跃迁，保证多 API 实例零竞态、防乱序覆盖且崩溃可通过 `stalled` 兜底收敛（保留既有 `executor` 信息）；放弃在 Runtime 保留推接口及把超时单拆为独立状态。
- **Effect** — 真实 PostgreSQL 迁移 `0016` 通过；经独立子代理 `pc-code-simplifier` 与 4 路 `pc-code-review` 全部修复 12 条高置信度发现后，全仓 `biome check`（209 文件 0 错误）、`pnpm -r typecheck`、`vitest run`（27 文件 / 86 用例，含真实 Redis/BullMQ `maxConcurrency=2` 并发背压与 Pub/Sub 取消集成测试）、`pnpm -r build` 及全部 5 组真实 Chromium Playwright E2E（含 `e2e/05-async-runtime-capacity.spec.ts` 验证 5 并发真实子进程重叠数 `≤ 2`、UI 取消与满载防死锁，27.2s）全部通过。
- **Commit** — `ea49136e6745`（`ea49136e6745369db37839795e0bc6792293b366`），分支 `iteration/API与Runtime异步解耦`（提交 `b39af01`、`5a51e41`、`5531e33`）。

## Background

当前 Playcraft 剧本执行采用控制面 API 同步阻塞等待并主动 HTTP 推送调用 Runtime（POST /invoke）的模式。随着并发量增长及未来长程、长时间剧本执行需求的引入，同步接口容易阻塞超时，推模式也缺少削峰与背压控制导致 Runtime 容易过载崩溃。本迭代旨在将剧本执行 API 改造为异步提交模式，通过异步链路（复用现有 Redis / BullMQ 技术栈）将 API 与 Runtime 解耦为生产-主动拉取模式，并在 Runtime 侧引入可配置的并发容量管理与背压机制。

## Goals

- [x] 实现 API 与 Runtime 基于异步链路的推改拉任务调度解耦（复用现有 Redis / BullMQ），API 投递执行指令、Runtime 主动拉取执行并回传状态与结果
  - [x] 设计异步任务队列协议、执行状态机（created/pending/running/cancelling/succeeded/failed/cancelled）与结果回传/等待机制
  - [x] 实现控制面队列投递与状态/结果持久化，替代直接 HTTP 推送调用 Runtime 的主路径
- [x] 将控制面剧本执行 API 改造为异步提交模式，支持长程剧本执行及状态/结果查询，并同步适配 Web 控制台与内部调用路径
  - [x] 将 POST /api/playbooks/:id/invoke 改造为异步提交接口，补齐执行状态/结果查询及 Web 控制台适配
  - [x] 适配剧本互调、草稿校验（/verify）、Agent 验证循环与连接器测试等依赖 Runtime 执行的路径
- [x] 实现 Runtime 并发容量管理与背压机制，支持可配置最大并发数，满载时停止继续拉取新任务并在槽位释放后恢复
  - [x] 在 apps/runtime 实现主动拉取 Worker、可配置最大并发上限（如默认 20）与满载背压停止拉取机制
  - [x] 补齐 Runtime 健康/容量可观测状态、优雅停机与超时/异常任务回收机制
- [x] 完成单元/集成测试、真实端到端验证、中英文架构文档同步与全仓门禁
  - [x] 补齐异步执行、并发容量上限背压与异常恢复的单元/集成测试及真实端到端验证，通过全仓门禁
  - [x] 同步更新 docs/architecture.md、docs/architecture.zh-CN.md 及受影响的说明文档

## Actions

1. 2026-12-29 21:55 - 完成技术方案与 7 状态机（created/pending/running/cancelling/succeeded/failed/cancelled）评审定案：采用双下行队列（pc-runtime-playbooks + pc-runtime-interactive 防子剧本死锁）+ 上行事件队列（pc-runtime-events）+ Redis 心跳/取消广播，用户确认直接开发并允许收尾同步 AGENTS.md
2. 2026-12-29 22:01 - 完成共享契约（7 状态机 + 队列协议 + 容量快照）、DDL 迁移 0016、Runtime 主动拉取 Worker 与容量管理（capacity.ts / queue-worker.ts / server.ts 健康探针），以及 API BullMQ 双队列调度/事件消费者/异步执行与取消接口，并移除旧 HttpPlaybookRunner
3. 2026-12-29 22:03 - 完成 Web 控制台异步执行适配：PlaybookDetailPage 试运行支持异步提交/轮询/状态展示/取消，PlaybookExecutionsPage 与 PlaybookExecutionDetailDrawer 补齐 7 状态标签、startedAt、实时轮询与取消操作，@pc/web typecheck 通过
4. 2026-12-29 22:09 - 完成单元/路由测试（capacity.test.ts / runtime.test.ts / playbook-executions.routes.test.ts）、真实 DB 迁移 0016、真实 Redis/BullMQ 端到端集成测试（queue-runner.integration.test.ts 暴露并修复 BullMQ custom jobId 禁止冒号与 tryAcquire 异常漏释放槽位问题），并同步更新 Playwright E2E 剧本试运行断言
5. 2026-12-29 22:12 - 同步更新中英文架构文档（docs/architecture.md / docs/architecture.zh-CN.md）及 apps/api/AGENTS.md、apps/runtime/AGENTS.md；优化 BullMqPlaybookRunner.start() 非阻塞启动容错；全仓 biome check、pnpm -r typecheck、vitest run（27 文件 / 86 用例，含真实 Redis/BullMQ 集成测试）与 pnpm -r build 全部通过
6. 2026-12-29 22:21 - 新增 Playwright E2E 用例 e2e/05-async-runtime-capacity.spec.ts 并修复 playwright.config.ts 透传 REDIS_URL 与 RUNTIME_MAX_CONCURRENCY=2；全套 5 组真实浏览器端到端测试（含推接口移除、5 并发背压、pending/running UI 取消、满载防死锁及连接器/子剧本/模型调用）全部通过（26.7s）
7. 2026-12-29 22:27 - Simplified the change before review: extracted #createTaskWorker/#processPlaybookJob/#processConnectorTestJob in queue-worker.ts, #requireExecutionRepo/#createExecutionRecord/#finishEmptyExecution/#runInlineFallback in service.ts, single-pass health accumulation and failure builders in queue-runner.ts/in-memory-runner.ts, and formatTerminalSummary/handleCancelExecution in web (all checks green)
8. 2026-12-29 22:43 - 修复四路代码审查全部 12 条高置信度发现（控制面/运行时控制 Redis 连接 5s 超时、close 先停拉再 drain、submit 短暂保留已完成标记防止 cancel 误覆盖、waitUntilFinished 超时级联取消与完成后清理敏感 Job、连接器测试取消 ID 对齐与预检、执行查询/取消权限与归属收紧、忽略 conn-test-* 非 UUID 失败事件、崩溃兜底保留已记录 executor 并脱敏错误文案、列表操作列按 list-taste 收进「更多」Dropdown + Modal.confirm、修复试运行轮询依赖与 Tab 一致性），全仓门禁与 5/5 真实浏览器 E2E 全部通过
