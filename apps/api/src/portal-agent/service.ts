import {
  type AuthUser,
  DASHBOARD_RANGES,
  type DashboardRange,
  type ModelRef,
  PORTAL_AGENT_SCOPE,
  PORTAL_AGENT_TARGET_TYPE,
  type PermissionCode,
  type PortalAgentCard,
  type PortalAgentMessage,
  type PortalAgentSessionSummary,
  type PortalPlaybookRunCard,
  isSystemAdmin,
} from "@pc/shared";
import { type ToolSet, stepCountIs, streamText, tool } from "ai";
import { z } from "zod";
import type { AgentBuildService } from "../agent-build/service.ts";
import type {
  AgentMessageRecord,
  AgentMessageRepository,
} from "../agent-message/repository.ts";
import { resolveConnectorAccessFilter } from "../auth/guards.ts";
import type { ConnectorService } from "../connector/service.ts";
import {
  type DashboardRepository,
  resolveDashboardWindow,
} from "../dashboard/repository.ts";
import { AppError } from "../errors.ts";
import type { ModelService } from "../model/service.ts";
import type { PlaybookExecutionRepository } from "../playbook/execution-repository.ts";
import type { PlaybookService } from "../playbook/service.ts";
import type { VariableService } from "../variable/service.ts";

export interface PortalAgentServiceDeps {
  readonly agentMessageRepository: AgentMessageRepository;
  readonly modelService: ModelService;
  readonly playbookService?: PlaybookService;
  readonly playbookExecutionRepository?: PlaybookExecutionRepository;
  readonly connectorService?: ConnectorService;
  readonly variableService?: VariableService;
  readonly dashboardRepository?: DashboardRepository;
  readonly agentBuildService?: AgentBuildService;
}

export interface PortalAgentStreamCallbacks {
  readonly signal?: AbortSignal;
  onStatus(status: string): void;
  onDelta(delta: string): void;
  onCard(card: PortalAgentCard): void;
}

const MAX_HISTORY_MESSAGES = 24;
const MAX_AGENT_STEPS = 12;
const MAX_PLAYBOOK_RUNS_PER_TURN = 5;
const EXECUTION_POLL_INTERVAL_MS = 350;
const EXECUTION_WAIT_TIMEOUT_MS = 60_000;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function normalizePortalSessionId(raw?: string): string {
  const trimmed = raw?.trim();
  if (!trimmed) return PORTAL_AGENT_SCOPE;
  if (!SESSION_ID_PATTERN.test(trimmed)) {
    throw new AppError(400, "INVALID_SESSION_ID", "非法的会话标识");
  }
  return trimmed;
}

function hasPermission(user: AuthUser, permission: PermissionCode): boolean {
  return isSystemAdmin(user.username) || user.permissions.includes(permission);
}

function toPortalMessage(record: AgentMessageRecord): PortalAgentMessage {
  return {
    id: record.id,
    role: record.role,
    content: record.content,
    cards: record.metadata?.cards ?? [],
    providerId: record.metadata?.providerId,
    modelId: record.metadata?.modelId,
    createdAt: record.createdAt.toISOString(),
  };
}

function buildSystemPrompt(user: AuthUser, toolNames: string[]): string {
  const displayName = user.nickName || user.username;
  return [
    "你是 Playcraft 控制台内置的通用门户 Agent，使用简洁、专业、第一人称的中文回答用户问题。",
    `当前用户：${displayName}（租户：${user.currentTenant?.name ?? user.tenantId ?? "未选择"}）。`,
    "工作方式：",
    "1. 你可以自主规划多阶段路径并连续调用工具：例如先用 `list_playbooks` / `get_playbook_detail` 查清可用剧本和入参 Schema，再用 `run_playbook` 执行剧本获取真实输出，根据输出继续调用其他查询或下一阶段剧本，最后综合所有结果给出清晰结论。",
    "2. 如果用户要新建或更新剧本/连接器：空白草稿用 `create_playbook` / `create_connector`；需要 AI 全自动构建用 `start_playbook_build` / `start_connector_build`；修改已有剧本时，按研发门禁流程依次调用 `get_playbook_draft` → `update_playbook_draft` → `confirm_playbook_stage`（requirements / design / develop）→ `test_playbook_draft` → `publish_playbook`。",
    "3. 如果剧本执行失败，先分析返回的 `errorCode` / `errorMessage`，必要时修正参数重试或查阅执行记录后再向用户总结。",
    "4. 只能使用当前会话中已授权提供的工具，不要猜测或编造用户无权访问的数据。",
    "5. 涉及加密变量或密钥时，永远只说明应用编码、变量键名与描述，绝不尝试猜解或索要明文。",
    "6. 查询和执行结果会以结构化卡片呈现给用户；最终回复请直接提炼关键分析结论与建议，不要机械重复粘贴整段 JSON。",
    `当前可用工具：${toolNames.length > 0 ? toolNames.join("、") : "无（仅可解答通用问题）"}。`,
  ].join("\n");
}

export class PortalAgentService {
  readonly #deps: PortalAgentServiceDeps;

  constructor(deps: PortalAgentServiceDeps) {
    this.#deps = deps;
  }

  async listSessions(
    tenantId: string,
    userId: string,
  ): Promise<PortalAgentSessionSummary[]> {
    const scopes = await this.#deps.agentMessageRepository.listScopes(
      tenantId,
      PORTAL_AGENT_TARGET_TYPE,
      userId,
    );
    return scopes.map((item) => ({
      id: item.scope,
      title: item.title || item.scope,
      messageCount: item.messageCount,
      updatedAt: item.updatedAt.toISOString(),
    }));
  }

  async listMessages(
    tenantId: string,
    userId: string,
    sessionId?: string,
  ): Promise<PortalAgentMessage[]> {
    const scope = normalizePortalSessionId(sessionId);
    const rows = await this.#deps.agentMessageRepository.listMessages(
      tenantId,
      PORTAL_AGENT_TARGET_TYPE,
      userId,
      scope,
    );
    return rows.map(toPortalMessage);
  }

  async clearMessages(
    tenantId: string,
    userId: string,
    sessionId?: string,
  ): Promise<void> {
    const scope = normalizePortalSessionId(sessionId);
    await this.#deps.agentMessageRepository.clearMessages(
      tenantId,
      PORTAL_AGENT_TARGET_TYPE,
      userId,
      scope,
    );
  }

  async #resolveModel(
    tenantId: string,
    requested?: ModelRef | null,
  ): Promise<ModelRef> {
    if (requested?.providerId && requested?.modelId) {
      return requested;
    }
    const groups = await this.#deps.modelService.listModelOptions(tenantId, {
      modelType: "chat",
    });
    const first = groups[0]?.models[0];
    if (!first) {
      throw new AppError(
        400,
        "MODEL_NOT_CONFIGURED",
        "当前租户尚未配置可用的对话模型，请先前往「模型供应商」配置",
      );
    }
    return { providerId: first.providerId, modelId: first.modelId };
  }

  async #waitForExecutionTerminal(
    tenantId: string,
    executionId: string,
    signal?: AbortSignal,
  ) {
    const execRepo = this.#deps.playbookExecutionRepository;
    if (!execRepo) return null;
    const deadline = Date.now() + EXECUTION_WAIT_TIMEOUT_MS;
    while (Date.now() < deadline && !signal?.aborted) {
      const detail = await execRepo.findById(tenantId, executionId);
      if (!detail) return null;
      if (
        detail.status === "succeeded" ||
        detail.status === "failed" ||
        detail.status === "cancelled"
      ) {
        return detail;
      }
      await new Promise((resolve) =>
        setTimeout(resolve, EXECUTION_POLL_INTERVAL_MS),
      );
    }
    return execRepo.findById(tenantId, executionId);
  }

  /** Build the permission-filtered toolset for a single Agent turn. */
  buildTools(
    tenantId: string,
    user: AuthUser,
    callbacks: {
      readonly signal?: AbortSignal;
      emitStatus(status: string): void;
      emitCard(card: PortalAgentCard): void;
    },
  ): ToolSet {
    const tools: ToolSet = {};
    let playbookRunsUsed = 0;

    const canDashboard =
      Boolean(this.#deps.dashboardRepository) &&
      (hasPermission(user, "playbook_execution:read") ||
        hasPermission(user, "playbook:read") ||
        hasPermission(user, "connector:read") ||
        hasPermission(user, "model:read"));

    if (canDashboard && this.#deps.dashboardRepository) {
      const dashboardRepo = this.#deps.dashboardRepository;
      tools.get_dashboard_overview = tool({
        description: "获取当前租户首页核心指标概览（按当前用户权限返回）",
        inputSchema: z.object({
          range: z.enum(DASHBOARD_RANGES).default("7d"),
        }),
        execute: async ({ range }) => {
          callbacks.emitStatus("正在读取指标概览…");
          const window = resolveDashboardWindow(range as DashboardRange);
          const [executions, playbooks, connectors, models] = await Promise.all(
            [
              hasPermission(user, "playbook_execution:read")
                ? dashboardRepo.getExecutionMetrics(tenantId, window)
                : Promise.resolve(null),
              hasPermission(user, "playbook:read")
                ? dashboardRepo.getPlaybookMetrics(tenantId)
                : Promise.resolve(null),
              hasPermission(user, "connector:read")
                ? dashboardRepo.getConnectorMetrics(tenantId)
                : Promise.resolve(null),
              hasPermission(user, "model:read")
                ? dashboardRepo.getModelMetrics(tenantId)
                : Promise.resolve(null),
            ],
          );
          const card: PortalAgentCard = {
            kind: "dashboard",
            range: window.range,
            totalExecutions: executions?.total ?? null,
            successRate: executions?.successRate ?? null,
            failedExecutions: executions?.failed ?? null,
            activeExecutions: executions?.active ?? null,
            publishedPlaybooks: playbooks?.published ?? null,
            totalPlaybooks: playbooks?.total ?? null,
            enabledConnectors: connectors?.enabled ?? null,
            modelCount: models?.modelCount ?? null,
          };
          callbacks.emitCard(card);
          return card;
        },
      });
    }

    if (hasPermission(user, "playbook:read") && this.#deps.playbookService) {
      const playbookService = this.#deps.playbookService;

      tools.list_playbooks = tool({
        description: "查询当前租户的剧本列表，可按关键词或状态过滤",
        inputSchema: z.object({
          keyword: z.string().optional(),
          status: z.enum(["draft", "published", "disabled"]).optional(),
          limit: z.number().int().min(1).max(15).default(8),
        }),
        execute: async ({ keyword, status, limit }) => {
          callbacks.emitStatus("正在查找可用剧本…");
          const res = await playbookService.listPlaybooks(tenantId, {
            keyword,
            status,
            page: 1,
            pageSize: limit,
          });
          const items = res.items.map((item) => ({
            id: item.id,
            code: item.code,
            name: item.name,
            status: item.status,
            description: item.description,
          }));
          callbacks.emitCard({ kind: "playbooks", items });
          return { total: res.total, items };
        },
      });

      tools.get_playbook_detail = tool({
        description: "获取单个剧本的详情与入参 Schema，用于准备执行参数",
        inputSchema: z.object({
          id: z.string().min(1),
        }),
        execute: async ({ id }) => {
          callbacks.emitStatus("正在读取剧本入参定义…");
          const detail = await playbookService.getPlaybookDetail(tenantId, id);
          return {
            id: detail.id,
            code: detail.code,
            name: detail.name,
            status: detail.status,
            description: detail.description,
            inputSchema: detail.design.inputSchema ?? null,
          };
        },
      });

      tools.get_playbook_draft = tool({
        description:
          "读取剧本当前可编辑草稿的完整内容（需求、设计、代码、测试用例与各门禁状态），用于修改或排障",
        inputSchema: z.object({
          playbookCode: z.string().min(1),
        }),
        execute: async ({ playbookCode }) => {
          callbacks.emitStatus(`正在读取剧本「${playbookCode}」草稿…`);
          try {
            const draft = await playbookService.getExternalPlaybookDraftByCode(
              tenantId,
              playbookCode,
            );
            return { ok: true, draft };
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            };
          }
        },
      });

      if (this.#deps.playbookExecutionRepository) {
        tools.run_playbook = tool({
          description:
            "执行一个已上线的剧本并等待返回真实结果（可用于多阶段自主分析与串联调用）",
          inputSchema: z.object({
            playbookCode: z.string().min(1),
            input: z.record(z.string(), z.unknown()).default({}),
          }),
          execute: async ({ playbookCode, input }) => {
            if (playbookRunsUsed >= MAX_PLAYBOOK_RUNS_PER_TURN) {
              return {
                ok: false,
                errorCode: "RUN_LIMIT_EXCEEDED",
                errorMessage: `单轮对话最多自动执行 ${MAX_PLAYBOOK_RUNS_PER_TURN} 次剧本，请先基于已有结果回复用户`,
              };
            }
            playbookRunsUsed += 1;

            const list = await playbookService.listPlaybooks(tenantId, {
              keyword: playbookCode,
              page: 1,
              pageSize: 5,
            });
            const matched = list.items.find(
              (item) => item.code === playbookCode,
            );
            if (!matched) {
              return {
                ok: false,
                errorCode: "PLAYBOOK_NOT_FOUND",
                errorMessage: `未找到编码为 ${playbookCode} 的剧本`,
              };
            }
            if (matched.status !== "published") {
              return {
                ok: false,
                errorCode: "PLAYBOOK_NOT_PUBLISHED",
                errorMessage: `剧本「${matched.name}」当前状态为 ${matched.status}，仅已上线剧本支持运行`,
              };
            }

            callbacks.emitStatus(`正在运行剧本「${matched.name}」…`);
            const accepted =
              await playbookService.submitPublishedPlaybookByCode(
                tenantId,
                matched.code,
                {
                  input: input ?? {},
                  actorUsername: user.username,
                },
              );

            const detail = await this.#waitForExecutionTerminal(
              tenantId,
              accepted.executionId,
              callbacks.signal,
            );

            const card: PortalPlaybookRunCard = {
              kind: "playbook_run",
              playbookId: matched.id,
              playbookCode: matched.code,
              playbookName: matched.name,
              executionId: accepted.executionId,
              traceId: accepted.traceId,
              input: input ?? {},
              status: detail?.status ?? accepted.status,
              output: detail?.output ?? null,
              errorCode: detail?.errorCode ?? null,
              errorMessage: detail?.errorMessage ?? "",
              durationMs: detail?.durationMs ?? null,
            };
            callbacks.emitCard(card);
            callbacks.emitStatus("正在分析执行结果…");

            return {
              ok: card.status === "succeeded",
              playbookCode: card.playbookCode,
              playbookName: card.playbookName,
              executionId: card.executionId,
              traceId: card.traceId,
              status: card.status,
              output: card.output,
              errorCode: card.errorCode,
              errorMessage: card.errorMessage,
              durationMs: card.durationMs,
            };
          },
        });
      }
    }

    if (
      hasPermission(user, "playbook_execution:read") &&
      this.#deps.playbookExecutionRepository
    ) {
      const execRepo = this.#deps.playbookExecutionRepository;
      tools.list_executions = tool({
        description: "查询当前租户的剧本执行记录，可按状态、来源或关键词筛选",
        inputSchema: z.object({
          status: z
            .enum([
              "created",
              "pending",
              "running",
              "cancelling",
              "succeeded",
              "failed",
              "cancelled",
            ])
            .optional(),
          source: z.enum(["test_run", "api", "schedule"]).optional(),
          keyword: z.string().optional(),
          limit: z.number().int().min(1).max(15).default(8),
        }),
        execute: async ({ status, source, keyword, limit }) => {
          callbacks.emitStatus("正在查询执行记录…");
          const res = await execRepo.listPage({
            tenantId,
            status,
            source,
            keyword,
            page: 1,
            pageSize: limit,
          });
          const items = res.items.map((item) => ({
            id: item.id,
            traceId: item.traceId,
            playbookId: item.playbookId,
            playbookCode: item.playbookCode,
            playbookName: item.playbookName,
            status: item.status,
            source: item.source,
            errorMessage: item.errorMessage,
            durationMs: item.durationMs,
            createdAt: item.createdAt,
          }));
          callbacks.emitCard({ kind: "executions", items });
          return { total: res.total, items };
        },
      });
    }

    if (hasPermission(user, "connector:read") && this.#deps.connectorService) {
      const connectorService = this.#deps.connectorService;
      const accessFilter = resolveConnectorAccessFilter(user, {
        allowConnectorRead: true,
      });
      tools.list_connectors = tool({
        description: "查询当前用户有权限查看的连接器列表",
        inputSchema: z.object({
          keyword: z.string().optional(),
          status: z.enum(["draft", "enabled", "disabled"]).optional(),
          limit: z.number().int().min(1).max(15).default(8),
        }),
        execute: async ({ keyword, status, limit }) => {
          callbacks.emitStatus("正在查询连接器…");
          const res = await connectorService.listConnectors(tenantId, {
            keyword,
            status,
            page: 1,
            pageSize: limit,
            accessFilter,
          });
          const items = res.items.map((item) => ({
            id: item.id,
            code: item.code,
            name: item.name,
            status: item.status,
            type: item.type,
            description: item.description,
          }));
          callbacks.emitCard({ kind: "connectors", items });
          return { total: res.total, items };
        },
      });
    }

    if (hasPermission(user, "model:read")) {
      const modelService = this.#deps.modelService;
      tools.list_models = tool({
        description: "查询当前租户已启用的模型供应商与可用模型",
        inputSchema: z.object({}),
        execute: async () => {
          callbacks.emitStatus("正在查询可用模型…");
          const groups = await modelService.listModelOptions(tenantId, {});
          const mapped = groups.map((group) => ({
            providerCode: group.providerCode,
            providerName: group.providerName,
            models: group.models.map((m) => ({
              modelId: m.modelId,
              modelName: m.name,
            })),
          }));
          callbacks.emitCard({ kind: "models", groups: mapped });
          return { groups: mapped };
        },
      });
    }

    if (hasPermission(user, "variable:read") && this.#deps.variableService) {
      const variableService = this.#deps.variableService;
      tools.list_variable_keys = tool({
        description:
          "查询当前租户的变量应用与变量键名元数据（仅返回键名、是否加密与说明，绝不返回值）",
        inputSchema: z.object({
          appCode: z.string().optional(),
        }),
        execute: async ({ appCode }) => {
          callbacks.emitStatus("正在查询变量键名…");
          const appsRes = await variableService.listApps(tenantId, {
            code: appCode,
            page: 1,
            pageSize: 10,
          });
          const apps = await Promise.all(
            appsRes.items.map(async (app) => {
              const entries = await variableService.listVariables(
                tenantId,
                app.id,
                { page: 1, pageSize: 50 },
              );
              return {
                id: app.id,
                code: app.code,
                name: app.name,
                description: app.description,
                keys: entries.items.map((entry) => ({
                  key: entry.key,
                  encrypted: entry.encrypted,
                  description: entry.description,
                })),
              };
            }),
          );
          callbacks.emitCard({ kind: "variables", apps });
          return { apps };
        },
      });
    }

    if (hasPermission(user, "playbook:write") && this.#deps.playbookService) {
      const playbookService = this.#deps.playbookService;
      const accessFilter = resolveConnectorAccessFilter(user);
      tools.create_playbook = tool({
        description: "创建一个空白草稿剧本（需要 playbook:write 权限）",
        inputSchema: z.object({
          code: z.string().min(1),
          name: z.string().min(1),
          description: z.string().default(""),
        }),
        execute: async ({ code, name, description }) => {
          callbacks.emitStatus(`正在创建剧本「${name}」…`);
          try {
            const created = await playbookService.createPlaybook(
              tenantId,
              user.username,
              { code, name, description },
            );
            callbacks.emitCard({
              kind: "playbooks",
              items: [
                {
                  id: created.id,
                  code: created.code,
                  name: created.name,
                  status: created.status,
                  description: created.description,
                },
              ],
            });
            return {
              ok: true,
              id: created.id,
              code: created.code,
              name: created.name,
              status: created.status,
              editPath: `/workspace/playbooks/edit?id=${created.id}`,
            };
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            };
          }
        },
      });

      tools.update_playbook_draft = tool({
        description:
          "更新剧本草稿的名称、描述、需求、设计（inputSchema/outputSchema/diagram/bindings）、代码或测试用例（需要 playbook:write 权限）",
        inputSchema: z.object({
          playbookCode: z.string().min(1),
          name: z.string().optional(),
          description: z.string().optional(),
          requirements: z.string().optional(),
          design: z.record(z.string(), z.unknown()).optional(),
          develop: z.record(z.string(), z.unknown()).optional(),
          testCases: z.array(z.record(z.string(), z.unknown())).optional(),
        }),
        execute: async ({
          playbookCode,
          name,
          description,
          requirements,
          design,
          develop,
          testCases,
        }) => {
          callbacks.emitStatus(`正在更新剧本「${playbookCode}」草稿…`);
          try {
            const updated =
              await playbookService.updateExternalPlaybookDraftByCode(
                tenantId,
                playbookCode,
                user.username,
                {
                  name,
                  description,
                  requirements,
                  design: design as never,
                  develop: develop as never,
                  testCases: testCases as never,
                },
                accessFilter,
              );
            callbacks.emitCard({
              kind: "playbooks",
              items: [
                {
                  id: updated.id,
                  code: updated.code,
                  name: updated.name,
                  status: updated.status,
                  description: updated.description,
                },
              ],
            });
            return {
              ok: true,
              code: updated.code,
              name: updated.name,
              stages: updated.stages,
              editPath: `/workspace/playbooks/edit?id=${updated.id}`,
            };
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            };
          }
        },
      });

      tools.confirm_playbook_stage = tool({
        description:
          "确认通过剧本的指定门禁阶段（requirements / design / develop，需要 playbook:write 权限）",
        inputSchema: z.object({
          playbookCode: z.string().min(1),
          stage: z.enum(["requirements", "design", "develop"]),
        }),
        execute: async ({ playbookCode, stage }) => {
          callbacks.emitStatus(`正在确认「${playbookCode}」的 ${stage} 阶段…`);
          try {
            const updated =
              await playbookService.confirmExternalPlaybookStageByCode(
                tenantId,
                playbookCode,
                stage,
                user.username,
                undefined,
                accessFilter,
              );
            return {
              ok: true,
              code: updated.code,
              stage,
              stages: updated.stages,
            };
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            };
          }
        },
      });

      tools.test_playbook_draft = tool({
        description:
          "运行剧本草稿的静态检查与测试用例（需要 playbook:write 权限）",
        inputSchema: z.object({
          playbookCode: z.string().min(1),
        }),
        execute: async ({ playbookCode }) => {
          callbacks.emitStatus(`正在测试剧本「${playbookCode}」…`);
          try {
            const report = await playbookService.testExternalPlaybookByCode(
              tenantId,
              playbookCode,
              undefined,
              user.username,
            );
            return { ok: report.ok, report };
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            };
          }
        },
      });

      tools.publish_playbook = tool({
        description:
          "发布已通过全部门禁测试的剧本草稿为新版本（需要 playbook:write 权限）",
        inputSchema: z.object({
          playbookCode: z.string().min(1),
          changelog: z.string().default(""),
        }),
        execute: async ({ playbookCode, changelog }) => {
          callbacks.emitStatus(`正在发布剧本「${playbookCode}」…`);
          try {
            const published =
              await playbookService.publishExternalPlaybookByCode(
                tenantId,
                playbookCode,
                user.username,
                { changelog },
                accessFilter,
              );
            callbacks.emitCard({
              kind: "playbooks",
              items: [
                {
                  id: published.id,
                  code: published.code,
                  name: published.name,
                  status: "published",
                  description: published.description,
                },
              ],
            });
            return {
              ok: true,
              code: published.code,
              name: published.name,
              activeVersion: published.activeVersion,
              detailPath: `/workspace/playbooks/detail?id=${published.id}`,
            };
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            };
          }
        },
      });

      if (this.#deps.agentBuildService) {
        const agentBuildService = this.#deps.agentBuildService;
        tools.start_playbook_build = tool({
          description:
            "发起 AI 智能构建剧本任务（后台自动完成需求/设计/代码/测试，需要 playbook:write 权限）",
          inputSchema: z.object({
            code: z.string().min(1),
            name: z.string().min(1),
            description: z.string().min(1),
          }),
          execute: async ({ code, name, description }) => {
            callbacks.emitStatus(`正在启动智能构建剧本「${name}」…`);
            try {
              const { playbook, job } =
                await agentBuildService.startPlaybookBuild(
                  tenantId,
                  user.username,
                  { code, name, description, clarifications: [] },
                  accessFilter,
                );
              const card: PortalAgentCard = {
                kind: "build_job",
                targetType: "playbook",
                targetId: playbook.id,
                code: playbook.code,
                name: playbook.name,
                jobId: job.id,
                status: job.status,
              };
              callbacks.emitCard(card);
              return {
                ok: true,
                targetType: "playbook",
                id: playbook.id,
                code: playbook.code,
                name: playbook.name,
                jobId: job.id,
                status: job.status,
                editPath: `/workspace/playbooks/edit?id=${playbook.id}`,
              };
            } catch (error) {
              return {
                ok: false,
                error: error instanceof Error ? error.message : String(error),
              };
            }
          },
        });
      }
    }

    if (hasPermission(user, "connector:write") && this.#deps.connectorService) {
      const connectorService = this.#deps.connectorService;
      tools.create_connector = tool({
        description:
          "创建一个空白 HTTP 连接器草稿（需要 connector:write 权限）",
        inputSchema: z.object({
          code: z.string().min(1),
          name: z.string().min(1),
          description: z.string().default(""),
        }),
        execute: async ({ code, name, description }) => {
          callbacks.emitStatus(`正在创建连接器「${name}」…`);
          try {
            const created = await connectorService.createConnector(
              tenantId,
              user.username,
              { code, name, description, type: "http" },
            );
            callbacks.emitCard({
              kind: "connectors",
              items: [
                {
                  id: created.id,
                  code: created.code,
                  name: created.name,
                  status: created.status,
                  type: created.type,
                  description: created.description,
                },
              ],
            });
            return {
              ok: true,
              id: created.id,
              code: created.code,
              name: created.name,
              status: created.status,
              editPath: `/integrations/connectors/edit?id=${created.id}`,
            };
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            };
          }
        },
      });

      if (this.#deps.agentBuildService) {
        const agentBuildService = this.#deps.agentBuildService;
        tools.start_connector_build = tool({
          description:
            "发起 AI 智能构建 HTTP 连接器任务（需要 connector:write 权限）",
          inputSchema: z.object({
            code: z.string().min(1),
            name: z.string().min(1),
            description: z.string().min(1),
          }),
          execute: async ({ code, name, description }) => {
            callbacks.emitStatus(`正在启动智能构建连接器「${name}」…`);
            try {
              const { connector, job } =
                await agentBuildService.startConnectorBuild(
                  tenantId,
                  user.username,
                  { code, name, description, clarifications: [] },
                );
              const card: PortalAgentCard = {
                kind: "build_job",
                targetType: "connector",
                targetId: connector.id,
                code: connector.code,
                name: connector.name,
                jobId: job.id,
                status: job.status,
              };
              callbacks.emitCard(card);
              return {
                ok: true,
                targetType: "connector",
                id: connector.id,
                code: connector.code,
                name: connector.name,
                jobId: job.id,
                status: job.status,
                editPath: `/integrations/connectors/edit?id=${connector.id}`,
              };
            } catch (error) {
              return {
                ok: false,
                error: error instanceof Error ? error.message : String(error),
              };
            }
          },
        });
      }
    }

    return tools;
  }

  async streamChat(
    tenantId: string,
    user: AuthUser,
    input: {
      readonly sessionId?: string;
      readonly message: string;
      readonly model?: ModelRef;
    },
    callbacks: PortalAgentStreamCallbacks,
  ): Promise<PortalAgentMessage> {
    const scope = normalizePortalSessionId(input.sessionId);
    const trimmed = input.message.trim();
    if (!trimmed) {
      throw new AppError(400, "EMPTY_MESSAGE", "消息内容不能为空");
    }

    const startedAt = Date.now();
    const model = await this.#resolveModel(tenantId, input.model);
    const { languageModel } =
      await this.#deps.modelService.resolveLanguageModel(
        tenantId,
        model.providerId,
        model.modelId,
      );

    const historyRows = await this.#deps.agentMessageRepository.listMessages(
      tenantId,
      PORTAL_AGENT_TARGET_TYPE,
      user.id,
      scope,
    );
    const recentHistory = historyRows
      .filter((row) => row.role === "user" || row.role === "assistant")
      .slice(-MAX_HISTORY_MESSAGES)
      .map((row) => ({
        role: row.role as "user" | "assistant",
        content: row.content,
      }));

    await this.#deps.agentMessageRepository.appendMessage({
      tenantId,
      targetType: PORTAL_AGENT_TARGET_TYPE,
      targetId: user.id,
      scope,
      role: "user",
      content: trimmed,
      metadata: null,
      createdBy: user.username,
    });

    const cards: PortalAgentCard[] = [];
    const tools = this.buildTools(tenantId, user, {
      signal: callbacks.signal,
      emitStatus: (status) => callbacks.onStatus(status),
      emitCard: (card) => {
        cards.push(card);
        callbacks.onCard(card);
      },
    });

    callbacks.onStatus("正在思考…");
    const result = streamText({
      model: languageModel,
      system: buildSystemPrompt(user, Object.keys(tools)),
      messages: [...recentHistory, { role: "user", content: trimmed }],
      tools,
      stopWhen: stepCountIs(MAX_AGENT_STEPS),
      abortSignal: callbacks.signal,
    });

    let fullText = "";
    for await (const part of result.textStream) {
      fullText += part;
      callbacks.onDelta(part);
    }

    const usage = await Promise.resolve(result.usage).catch(() => undefined);
    const saved = await this.#deps.agentMessageRepository.appendMessage({
      tenantId,
      targetType: PORTAL_AGENT_TARGET_TYPE,
      targetId: user.id,
      scope,
      role: "assistant",
      content: fullText,
      metadata: {
        providerId: model.providerId,
        modelId: model.modelId,
        inputTokens: usage?.inputTokens,
        outputTokens: usage?.outputTokens,
        totalTokens: usage?.totalTokens,
        durationMs: Date.now() - startedAt,
        ...(cards.length > 0 ? { cards } : {}),
      },
      createdBy: user.username,
    });

    return toPortalMessage(saved);
  }
}
