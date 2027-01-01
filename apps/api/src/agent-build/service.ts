import type {
  AgentBuildClarifyRequest,
  AgentBuildClarifyResponse,
  AgentBuildJobDetail,
  AgentBuildRetryRequest,
  AgentBuildStage,
  AgentBuildStageEvent,
  AgentBuildStartRequest,
  AgentBuildTargetType,
  ClarifyQuestion,
  ClarifyRoundRecord,
  ConnectorDetail,
  ConnectorDraft,
  ConnectorItem,
  HttpConnectorConfig,
  ModelRef,
  PlaybookConnectorBinding,
  PlaybookDependencyBinding,
  PlaybookDetail,
  PlaybookItem,
  PlaybookModelBinding,
} from "@pc/shared";
import { formatPlaybookModelAlias } from "@pc/shared";
import { generateText, stepCountIs, tool } from "ai";
import type { Redis } from "ioredis";
import { z } from "zod";
import type { ConnectorService } from "../connector/service.ts";
import { validateConnectorDraft } from "../connector/validation.ts";
import { AppError } from "../errors.ts";
import type { ModelService } from "../model/service.ts";
import {
  PLAYBOOK_CONTEXT_CONTRACT,
  extractStreamErrorMessage,
  formatDiagramSection,
  parseJsonObjectFromModel,
  stripCodeFence,
} from "../playbook/ai-assistant-helpers.ts";
import type { PlaybookAiAssistant } from "../playbook/ai-assistant.ts";
import type { PlaybookService } from "../playbook/service.ts";
import {
  type AgentBuildJobRecord,
  type AgentBuildJobRepository,
  toAgentBuildJobDetail,
  toAgentBuildJobSummary,
} from "./repository.ts";

const MAX_CLARIFY_ROUNDS = 3;
const MAX_QUESTIONS_PER_ROUND = 3;
const MAX_AUTO_REPAIR_ATTEMPTS = 3;

const clarifyOutputZod = z.object({
  ready: z.boolean(),
  reasoning: z.string().optional(),
  questions: z
    .array(
      z.object({
        id: z.string().min(1),
        question: z.string().min(1),
        type: z.enum(["single", "multi", "text"]),
        options: z
          .array(
            z.object({
              value: z.string().min(1),
              label: z.string().min(1),
            }),
          )
          .optional(),
        placeholder: z.string().optional(),
      }),
    )
    .max(MAX_QUESTIONS_PER_ROUND)
    .default([]),
});

function formatClarificationsText(history: ClarifyRoundRecord[]): string {
  if (history.length === 0) return "（无补充问答）";
  const lines: string[] = [];
  for (const round of history) {
    lines.push(`第 ${round.round} 轮：`);
    for (const ans of round.answers) {
      if (ans.skipped) {
        lines.push(`- 问题：${ans.question}\n  回答：（用户跳过）`);
        continue;
      }
      const parts: string[] = [];
      if (ans.selectedOptions && ans.selectedOptions.length > 0) {
        parts.push(ans.selectedOptions.join("、"));
      }
      if (ans.text?.trim()) {
        parts.push(ans.text.trim());
      }
      lines.push(
        `- 问题：${ans.question}\n  回答：${parts.length > 0 ? parts.join("；") : "（空）"}`,
      );
    }
  }
  return lines.join("\n");
}

function initialStages(targetType: AgentBuildTargetType): AgentBuildStage[] {
  if (targetType === "playbook") {
    return [
      { key: "requirements", label: "需求", status: "pending", events: [] },
      { key: "design", label: "设计", status: "pending", events: [] },
      { key: "develop", label: "开发", status: "pending", events: [] },
      { key: "test", label: "测试", status: "pending", events: [] },
      { key: "release", label: "发布", status: "pending", events: [] },
    ];
  }
  return [
    { key: "parse", label: "解析配置", status: "pending", events: [] },
    { key: "validate", label: "校验结构", status: "pending", events: [] },
    { key: "test", label: "连通测试", status: "pending", events: [] },
    { key: "finalize", label: "完成启用", status: "pending", events: [] },
  ];
}

function hasUnresolvedPlaceholders(config: HttpConnectorConfig): boolean {
  const regex = /\{\{\s*[a-zA-Z0-9_.-]+\s*\}\}/;
  if (regex.test(config.url)) return true;
  if (config.headers.some((h) => regex.test(h.key) || regex.test(h.value))) {
    return true;
  }
  if (config.query.some((q) => regex.test(q.key) || regex.test(q.value))) {
    return true;
  }
  if (config.body && regex.test(config.body)) return true;
  return false;
}

const AGENT_BUILD_CANCEL_CHANNEL = "pc:agent-build:cancel";

export class AgentBuildService {
  readonly #repo: AgentBuildJobRepository;
  readonly #modelService: ModelService;
  readonly #playbookService: PlaybookService;
  readonly #playbookAi: PlaybookAiAssistant;
  readonly #connectorService: ConnectorService;
  readonly #redis?: Redis;
  #cancelSub?: Redis;
  readonly #activeControllers = new Map<string, AbortController>();

  constructor(options: {
    repo: AgentBuildJobRepository;
    modelService: ModelService;
    playbookService: PlaybookService;
    playbookAi: PlaybookAiAssistant;
    connectorService: ConnectorService;
    redis?: Redis;
  }) {
    this.#repo = options.repo;
    this.#modelService = options.modelService;
    this.#playbookService = options.playbookService;
    this.#playbookAi = options.playbookAi;
    this.#connectorService = options.connectorService;
    this.#redis = options.redis;
    if (this.#redis) {
      const sub = this.#redis.duplicate();
      sub.on("error", () => {
        // Ignore transient Redis disconnect errors; cancel falls back to DB check
      });
      sub.on("message", (channel, message) => {
        if (channel !== AGENT_BUILD_CANCEL_CHANNEL) return;
        const controller = this.#activeControllers.get(message);
        if (controller) {
          controller.abort();
          this.#activeControllers.delete(message);
        }
      });
      void sub.subscribe(AGENT_BUILD_CANCEL_CHANNEL).catch(() => {});
      this.#cancelSub = sub;
    }
  }

  async close(): Promise<void> {
    for (const controller of this.#activeControllers.values()) {
      controller.abort();
    }
    this.#activeControllers.clear();
    if (this.#cancelSub) {
      await this.#cancelSub
        .unsubscribe(AGENT_BUILD_CANCEL_CHANNEL)
        .catch(() => {});
      this.#cancelSub.disconnect();
      this.#cancelSub = undefined;
    }
  }

  async #resolveModel(
    tenantId: string,
    requested?: ModelRef | null,
  ): Promise<ModelRef> {
    if (requested?.providerId && requested?.modelId) {
      return requested;
    }
    const groups = await this.#modelService.listModelOptions(tenantId, {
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

  #buildSearchConnectorsTool(
    tenantId: string,
    accessFilter?: { userId: string; roleIds: string[] },
  ) {
    return tool({
      description:
        "按关键词检索当前租户下已启用的连接器目录，返回连接器编码、名称、描述、激活版本及输入/输出参数定义。",
      inputSchema: z.object({
        keyword: z
          .string()
          .optional()
          .describe("搜索关键词，如 health、github、feishu；留空返回可用列表"),
      }),
      execute: async ({ keyword }) => {
        const res = await this.#connectorService.listConnectors(tenantId, {
          keyword: keyword?.trim() || undefined,
          status: "enabled",
          page: 1,
          pageSize: 15,
          ...(accessFilter ? { accessFilter } : {}),
        });
        const items = await Promise.all(
          res.items
            .filter((item) => item.activeVersionId && item.activeVersion)
            .map(async (item) => {
              const detail = await this.#connectorService.getConnectorDetail(
                tenantId,
                item.id,
              );
              const activeVer = detail.versions.find(
                (v) => v.id === item.activeVersionId,
              );
              return {
                connectorId: item.id,
                connectorCode: item.code,
                connectorName: item.name,
                description: item.description,
                connectorVersionId: item.activeVersionId,
                connectorVersion: item.activeVersion,
                schemas: activeVer?.schemas ?? null,
              };
            }),
        );
        return { total: items.length, connectors: items };
      },
    });
  }

  #buildSearchPlaybooksTool(tenantId: string) {
    return tool({
      description:
        "按关键词检索当前租户下已发布的剧本目录，返回剧本编码、名称、描述、激活版本及输入/输出参数定义，用于判断能否通过 ctx.playbook(alias).call(input) 复用已有剧本。",
      inputSchema: z.object({
        keyword: z
          .string()
          .optional()
          .describe("搜索关键词；留空返回可用已发布剧本列表"),
      }),
      execute: async ({ keyword }) => {
        const res = await this.#playbookService.listPlaybooks(tenantId, {
          keyword: keyword?.trim() || undefined,
          status: "published",
          page: 1,
          pageSize: 15,
        });
        const items = await Promise.all(
          res.items
            .filter(
              (item) => item.activeVersionId && item.activeVersion !== null,
            )
            .map(async (item) => {
              const detail = await this.#playbookService.getPlaybookDetail(
                tenantId,
                item.id,
              );
              const activeVer = detail.versions.find(
                (v) => v.id === item.activeVersionId,
              );
              return {
                playbookId: item.id,
                playbookCode: item.code,
                playbookName: item.name,
                description: item.description,
                playbookVersionId: item.activeVersionId,
                playbookVersion: item.activeVersion,
                inputSchema: activeVer?.design.inputSchema ?? null,
                outputSchema: activeVer?.design.outputSchema ?? null,
              };
            }),
        );
        return { total: items.length, playbooks: items };
      },
    });
  }

  #buildSearchModelsTool(tenantId: string) {
    return tool({
      description:
        "检索当前租户下已启用的 chat 模型列表，返回 ref（modelId@providerCode）、模型名、供应商编码与供应商名。",
      inputSchema: z.object({
        keyword: z.string().optional().describe("可选的搜索关键词"),
      }),
      execute: async ({ keyword }) => {
        const groups = await this.#modelService.listModelOptions(tenantId, {
          modelType: "chat",
        });
        const kw = keyword?.trim().toLowerCase() ?? "";
        const models = groups
          .flatMap((group) =>
            group.models.map((m) => ({
              alias: formatPlaybookModelAlias(m.modelId, group.providerCode),
              providerId: group.providerId,
              providerCode: group.providerCode,
              providerName: group.providerName,
              modelId: m.modelId,
              modelName: m.name,
            })),
          )
          .filter(
            (m) =>
              !kw ||
              m.alias.toLowerCase().includes(kw) ||
              m.modelName.toLowerCase().includes(kw) ||
              m.modelId.toLowerCase().includes(kw) ||
              m.providerName.toLowerCase().includes(kw) ||
              m.providerCode.toLowerCase().includes(kw),
          )
          .slice(0, 30);
        return { total: models.length, models };
      },
    });
  }

  async #clarify(
    tenantId: string,
    targetType: AgentBuildTargetType,
    req: AgentBuildClarifyRequest,
    connectorAccessFilter?: { userId: string; roleIds: string[] },
  ): Promise<AgentBuildClarifyResponse> {
    const history = req.history ?? [];
    if (req.round >= MAX_CLARIFY_ROUNDS) {
      return { ready: true, questions: [] };
    }

    const modelRef = await this.#resolveModel(tenantId, req.model);
    const { languageModel } = await this.#modelService.resolveLanguageModel(
      tenantId,
      modelRef.providerId,
      modelRef.modelId,
    );

    const targetLabel = targetType === "playbook" ? "剧本" : "连接器";
    const domainFocus =
      targetType === "playbook"
        ? "需要搞清楚：1) 剧本的核心目标与触发输入；2) 关键处理步骤/判断规则；3) 期望返回的结果字段；4) 是否需要调用外部系统或连接器。"
        : "需要搞清楚：1) 目标服务和接口地址/请求方式（用户可能在描述里粘贴了 cURL 或接口文档，可直接提取）；2) 鉴权方式（只问类型如 Bearer/API Key/无，不要索要真实密钥）；3) 动态输入参数；4) 期望返回的数据结构（JSON/Text/Binary）。";

    const system = `你是 Playcraft 的${targetLabel}需求澄清助手，服务对象是非技术背景用户。
请用简洁、口语化的中文判断当前信息是否足以自动构建${targetLabel}。
${domainFocus}
${
  targetType === "playbook"
    ? "你可以按需调用 search_connectors 查询当前租户是否已有可用的连接器，调用 search_playbooks 查询是否已有可复用的已发布子剧本，以及调用 search_models 查询可用的 chat 模型，避免询问多余的问题。"
    : ""
}

输出要求：只输出合法 JSON 对象，不要包含 Markdown 代码块或多余说明，格式为：
{
  "ready": boolean,
  "reasoning": "简短说明（不超过 30 字）",
  "questions": [
    {
      "id": "q1",
      "question": "简短直白的问题",
      "type": "single" | "multi" | "text",
      "options": [{ "value": "选项值", "label": "简短选项文案" }],
      "placeholder": "其他补充（可选）"
    }
  ]
}
规则：
- 如果信息已经足够（或者用户已通过描述/cURL/问答给出核心要素），设置 ready=true，questions=[]。
- 如果还需要追问，设置 ready=false，最多提出 ${MAX_QUESTIONS_PER_ROUND} 个最关键的问题，优先用 single/multi 降低用户输入门槛。
- 不要重复问已经回答或已经跳过的问题。
- 严禁向连接器用户索要真实 Token/API Key/密码。`;

    const userPrompt = `当前是第 ${req.round + 1} 轮判断（最多 ${MAX_CLARIFY_ROUNDS} 轮）。
${targetLabel}名称：${req.name}
${targetLabel}编码：${req.code}
用户描述：${req.description?.trim() || "（未填写）"}
历史问答：
${formatClarificationsText(history)}`;

    try {
      const result = await generateText({
        model: languageModel,
        system,
        prompt: userPrompt,
        ...(targetType === "playbook"
          ? {
              tools: {
                search_connectors: this.#buildSearchConnectorsTool(
                  tenantId,
                  connectorAccessFilter,
                ),
                search_playbooks: this.#buildSearchPlaybooksTool(tenantId),
                search_models: this.#buildSearchModelsTool(tenantId),
              },
              stopWhen: stepCountIs(5),
            }
          : {}),
      });
      const parsedObj = parseJsonObjectFromModel(result.text, "需求澄清结果");
      const parsed = clarifyOutputZod.safeParse(parsedObj);
      if (!parsed.success) {
        return { ready: true, questions: [] };
      }
      const normalizedQuestions: ClarifyQuestion[] = parsed.data.questions
        .slice(0, MAX_QUESTIONS_PER_ROUND)
        .map((q) => ({
          id: q.id,
          question: q.question,
          type:
            (q.type === "single" || q.type === "multi") &&
            (!q.options || q.options.length === 0)
              ? "text"
              : q.type,
          ...(q.options && q.options.length > 0 ? { options: q.options } : {}),
          ...(q.placeholder ? { placeholder: q.placeholder } : {}),
        }));
      return {
        ready: parsed.data.ready || normalizedQuestions.length === 0,
        questions: normalizedQuestions,
        reasoning: parsed.data.reasoning,
      };
    } catch (error) {
      throw new AppError(
        502,
        "AGENT_CLARIFY_FAILED",
        `智能追问失败：${extractStreamErrorMessage(error)}`,
      );
    }
  }

  async clarifyPlaybook(
    tenantId: string,
    req: AgentBuildClarifyRequest,
    connectorAccessFilter?: { userId: string; roleIds: string[] },
  ): Promise<AgentBuildClarifyResponse> {
    return this.#clarify(tenantId, "playbook", req, connectorAccessFilter);
  }

  async clarifyConnector(
    tenantId: string,
    req: AgentBuildClarifyRequest,
  ): Promise<AgentBuildClarifyResponse> {
    return this.#clarify(tenantId, "connector", req);
  }

  async startPlaybookBuild(
    tenantId: string,
    actorUsername: string,
    req: AgentBuildStartRequest,
    connectorAccessFilter?: { userId: string; roleIds: string[] },
  ): Promise<{ playbook: PlaybookDetail; job: AgentBuildJobDetail }> {
    const modelRef = await this.#resolveModel(tenantId, req.model);
    const created = await this.#playbookService.createPlaybook(
      tenantId,
      actorUsername,
      {
        code: req.code,
        name: req.name,
        description: req.description,
        icon: req.icon,
      },
    );
    const job = await this.#repo.create({
      tenantId,
      targetType: "playbook",
      targetId: created.id,
      stages: initialStages("playbook"),
      clarifications: req.clarifications ?? [],
      model: modelRef,
      createdBy: actorUsername,
    });
    this.#launchJob(job, {
      name: created.name,
      code: created.code,
      description: created.description,
      connectorAccessFilter,
    });
    return {
      playbook: { ...created, latestBuildJob: toAgentBuildJobSummary(job) },
      job: toAgentBuildJobDetail(job),
    };
  }

  async startConnectorBuild(
    tenantId: string,
    actorUsername: string,
    req: AgentBuildStartRequest,
  ): Promise<{ connector: ConnectorDetail; job: AgentBuildJobDetail }> {
    const modelRef = await this.#resolveModel(tenantId, req.model);
    const created = await this.#connectorService.createConnector(
      tenantId,
      actorUsername,
      {
        code: req.code,
        name: req.name,
        description: req.description,
        icon: req.icon,
        type: "http",
      },
    );
    const job = await this.#repo.create({
      tenantId,
      targetType: "connector",
      targetId: created.id,
      stages: initialStages("connector"),
      clarifications: req.clarifications ?? [],
      model: modelRef,
      createdBy: actorUsername,
    });
    this.#launchJob(job, {
      name: created.name,
      code: created.code,
      description: created.description,
    });
    return {
      connector: { ...created, latestBuildJob: toAgentBuildJobSummary(job) },
      job: toAgentBuildJobDetail(job),
    };
  }

  async getJob(tenantId: string, jobId: string): Promise<AgentBuildJobDetail> {
    const job = await this.#repo.findById(tenantId, jobId);
    if (!job) {
      throw new AppError(404, "AGENT_BUILD_JOB_NOT_FOUND", "构建任务不存在");
    }
    return toAgentBuildJobDetail(job);
  }

  async cancelJob(
    tenantId: string,
    jobId: string,
  ): Promise<AgentBuildJobDetail> {
    const job = await this.#repo.findById(tenantId, jobId);
    if (!job) {
      throw new AppError(404, "AGENT_BUILD_JOB_NOT_FOUND", "构建任务不存在");
    }
    const controller = this.#activeControllers.get(jobId);
    if (controller) {
      controller.abort();
      this.#activeControllers.delete(jobId);
    }
    if (this.#redis) {
      await this.#redis
        .publish(AGENT_BUILD_CANCEL_CHANNEL, jobId)
        .catch(() => {});
    }
    if (job.status === "queued" || job.status === "running") {
      const stages = structuredClone(job.stages);
      const running = stages.find((s) => s.status === "running");
      if (running) {
        running.liveText = undefined;
        running.events = [
          ...(running.events ?? []),
          { kind: "err", text: "用户已取消构建" },
        ];
      }
      const updated = await this.#repo.update(tenantId, jobId, {
        status: "cancelled",
        stages,
        errorMessage: "用户已取消构建",
        finishedAt: new Date(),
      });
      return toAgentBuildJobDetail(updated ?? job);
    }
    return toAgentBuildJobDetail(job);
  }

  async retryJob(
    tenantId: string,
    actorUsername: string,
    jobId: string,
    payload?: AgentBuildRetryRequest,
    connectorAccessFilter?: { userId: string; roleIds: string[] },
  ): Promise<AgentBuildJobDetail> {
    const prev = await this.#repo.findById(tenantId, jobId);
    if (!prev) {
      throw new AppError(404, "AGENT_BUILD_JOB_NOT_FOUND", "构建任务不存在");
    }
    if (prev.status === "queued" || prev.status === "running") {
      throw new AppError(409, "JOB_STILL_RUNNING", "构建任务仍在运行中");
    }
    const latestMap = await this.#repo.listLatestByTargets(
      tenantId,
      prev.targetType,
      [prev.targetId],
    );
    const latest = latestMap.get(prev.targetId);
    if (latest && (latest.status === "queued" || latest.status === "running")) {
      throw new AppError(409, "JOB_STILL_RUNNING", "构建任务仍在运行中");
    }
    const meta =
      prev.targetType === "playbook"
        ? await this.#playbookService.getPlaybookDetail(tenantId, prev.targetId)
        : await this.#connectorService.getConnectorDetail(
            tenantId,
            prev.targetId,
          );
    const failedStage = prev.stages.find((s) => s.status === "failed");
    const prevFailureContext =
      failedStage?.output?.type === "markdown"
        ? failedStage.output.content
        : prev.errorMessage || "";
    const nextJob = await this.#repo.create({
      tenantId,
      targetType: prev.targetType,
      targetId: prev.targetId,
      stages: initialStages(prev.targetType),
      clarifications: payload?.clarifications ?? prev.clarifications,
      model: prev.model,
      createdBy: actorUsername,
    });
    this.#launchJob(nextJob, {
      name: meta.name,
      code: meta.code,
      description: meta.description,
      previousFailure: prevFailureContext || undefined,
      connectorAccessFilter,
    });
    return toAgentBuildJobDetail(nextJob);
  }

  async #attachLatestJobs<
    T extends {
      id: string;
      latestBuildJob?:
        | AgentBuildJobDetail
        | ReturnType<typeof toAgentBuildJobSummary>
        | null;
    },
  >(
    tenantId: string,
    targetType: AgentBuildTargetType,
    items: T[],
  ): Promise<T[]> {
    const map = await this.#repo.listLatestByTargets(
      tenantId,
      targetType,
      items.map((item) => item.id),
    );
    return items.map((item) => {
      const job = map.get(item.id);
      return job
        ? { ...item, latestBuildJob: toAgentBuildJobSummary(job) }
        : item;
    });
  }

  async attachLatestPlaybookJobs(
    tenantId: string,
    items: PlaybookItem[],
  ): Promise<PlaybookItem[]> {
    return this.#attachLatestJobs(tenantId, "playbook", items);
  }

  async attachLatestConnectorJobs(
    tenantId: string,
    items: ConnectorItem[],
  ): Promise<ConnectorItem[]> {
    return this.#attachLatestJobs(tenantId, "connector", items);
  }

  #launchJob(
    job: AgentBuildJobRecord,
    meta: {
      name: string;
      code: string;
      description: string;
      previousFailure?: string;
      connectorAccessFilter?: { userId: string; roleIds: string[] };
    },
  ): void {
    const controller = new AbortController();
    this.#activeControllers.set(job.id, controller);
    const task =
      job.targetType === "playbook"
        ? this.#runPlaybookJob(job, meta, controller.signal)
        : this.#runConnectorJob(job, meta, controller.signal);
    void task
      .catch((error) => {
        console.warn(
          `[agent-build] unhandled error in background job ${job.id}:`,
          error instanceof Error ? error.message : String(error),
        );
      })
      .finally(() => {
        this.#activeControllers.delete(job.id);
      });
  }

  #createStageUpdater(job: AgentBuildJobRecord, signal: AbortSignal) {
    const stages = structuredClone(job.stages);
    const get = (key: string) => stages.find((s) => s.key === key);
    const addEvent = (
      key: string,
      kind: AgentBuildStageEvent["kind"],
      text: string,
    ) => {
      const target = get(key);
      if (!target) return;
      if (!target.events) target.events = [];
      target.events.push({ kind, text });
    };
    const setStage = (
      key: string,
      patch: Partial<Omit<AgentBuildStage, "key" | "label">>,
    ) => {
      const target = get(key);
      if (!target) return;
      Object.assign(target, patch);
    };
    const assertActive = async () => {
      if (signal.aborted) throw new Error("CANCELLED");
      const current = await this.#repo.findById(job.tenantId, job.id);
      if (!current || current.status === "cancelled") {
        throw new Error("CANCELLED");
      }
    };
    const flush = async (
      status: "running" | "succeeded" | "failed" | "cancelled",
      errorMessage?: string | null,
    ) => {
      if (status !== "cancelled") {
        const current = await this.#repo.findById(job.tenantId, job.id);
        if (!current || current.status === "cancelled") {
          throw new Error("CANCELLED");
        }
      }
      await this.#repo.update(job.tenantId, job.id, {
        status,
        stages,
        ...(errorMessage !== undefined ? { errorMessage } : {}),
        ...(status === "succeeded" ||
        status === "failed" ||
        status === "cancelled"
          ? { finishedAt: new Date() }
          : {}),
      });
    };
    return { stages, addEvent, setStage, flush, assertActive };
  }

  async #summarizeFailure(
    tenantId: string,
    modelRef: ModelRef,
    targetLabel: string,
    meta: { name: string; description: string },
    errorText: string,
    signal?: AbortSignal,
  ): Promise<string> {
    try {
      const { languageModel } = await this.#modelService.resolveLanguageModel(
        tenantId,
        modelRef.providerId,
        modelRef.modelId,
      );
      const res = await generateText({
        model: languageModel,
        ...(signal ? { abortSignal: signal } : {}),
        system:
          "你是 Playcraft 助手。请用 2-3 句简明、直白的中文总结本次构建失败的原因以及用户重试时可以补充哪些信息。不要使用套话，不要输出标题。",
        prompt: `${targetLabel}名称：${meta.name}\n描述：${meta.description || "（未填写）"}\n失败详情：${errorText}`,
      });
      return res.text.trim();
    } catch {
      return errorText;
    }
  }

  async #runPlaybookJob(
    job: AgentBuildJobRecord,
    meta: {
      name: string;
      code: string;
      description: string;
      previousFailure?: string;
      connectorAccessFilter?: { userId: string; roleIds: string[] };
    },
    signal: AbortSignal,
  ): Promise<void> {
    const { stages, addEvent, setStage, flush, assertActive } =
      this.#createStageUpdater(job, signal);
    const assertNotAborted = assertActive;

    try {
      await flush("running");
      const modelRef = job.model ?? (await this.#resolveModel(job.tenantId));
      const { languageModel } = await this.#modelService.resolveLanguageModel(
        job.tenantId,
        modelRef.providerId,
        modelRef.modelId,
      );
      const brief = [
        `剧本名称：${meta.name}`,
        `剧本编码：${meta.code}`,
        meta.description ? `描述：${meta.description}` : "",
        meta.previousFailure
          ? `上次构建失败原因总结（请重点规避并解决）：\n${meta.previousFailure}`
          : "",
        `用户补充问答：\n${formatClarificationsText(job.clarifications)}`,
      ]
        .filter(Boolean)
        .join("\n\n");

      // Stage 1: Requirements (with on-demand search tools)
      await assertNotAborted();
      setStage("requirements", { status: "running", liveText: "生成中…" });
      addEvent("requirements", "info", "开始生成需求文档");
      await flush("running");
      const searchConnectorsTool = this.#buildSearchConnectorsTool(
        job.tenantId,
        meta.connectorAccessFilter,
      );
      const searchPlaybooksTool = this.#buildSearchPlaybooksTool(job.tenantId);
      const searchModelsTool = this.#buildSearchModelsTool(job.tenantId);
      const sopGen = await generateText({
        model: languageModel,
        abortSignal: signal,
        system: `你是 Playcraft 的剧本需求文档编写专家。
核心原则：
1. 先查后写，优先复用：
   - 剧本运行在受控沙箱中（入口为 \`export async function execute(input, ctx)\`），不能自由发起网络请求，也不能在运行时动态搜索连接器、剧本或模型目录。
   - 若需求可能涉及外部系统、接口或健康检查，必须先调用 \`search_connectors\` 查询已启用的连接器。
   - 若需求可能复用平台已有能力，必须先调用 \`search_playbooks\` 查询已发布的子剧本。
   - 若需求需要语义分类、摘要、抽取等 LLM 推理能力，调用 \`search_models\` 查询已启用的 chat 模型，并在需求文档中写明调用方式 \`ctx.model("<modelId>@<providerCode>").chat(...)\`。
   - 若已有连接器或子剧本能直接满足需求，输入与输出应直接对齐它，明确写明调用方式（\`ctx.connector("<编码>").call(params)\` 或 \`ctx.playbook("<编码>").call(input)\`），不要重复造轮子。
2. 最小够用与边界三分法：
   - 不要写平台已兜底的内容：超时控制、网络重试、耗时统计（duration_ms）、时间戳（timestamp）、敏感信息脱敏（redacted）、连接器查找与权限校验。
   - 不要编造用户未要求的包装字段或架构：如 candidates、metadata、message、排序规则或虚构的 \`ctx.redact\` 等 API。
   - 只保留真正影响业务输出口径的边界与异常处理（判别标准：去掉它，平台兜不了底且会改变业务返回结果 → 用一两句话写清；否则不写）。
3. 篇幅服从复杂度：简单需求用简短直白的几句话说清即可，不要强行凑章节。输出简洁、可执行的 Markdown。`,
        prompt: `请根据以下信息编写剧本需求文档：\n\n${brief}`,
        tools: {
          search_connectors: searchConnectorsTool,
          search_playbooks: searchPlaybooksTool,
          search_models: searchModelsTool,
        },
        stopWhen: stepCountIs(5),
      });
      const requirements = sopGen.text.trim();
      setStage("requirements", {
        status: "passed",
        liveText: undefined,
        output: { type: "markdown", content: requirements },
      });
      addEvent("requirements", "ok", "需求文档生成完成");
      await this.#playbookService.confirmStage(
        job.tenantId,
        job.targetId,
        "requirements",
        job.createdBy,
        { requirements },
      );

      // Stage 2: Design (extract schemas, select dependencies, generate test cases)
      await assertNotAborted();
      setStage("design", { status: "running", liveText: "设计中…" });
      addEvent("design", "info", "开始提取参数定义、依赖与测试用例");
      await flush("running");
      let draftConnectors: PlaybookConnectorBinding[] = [];
      let draftPlaybooks: PlaybookDependencyBinding[] = [];
      let draftModels: PlaybookModelBinding[] = [];
      const connectorSchemasNote: string[] = [];
      const playbookSchemasNote: string[] = [];
      const setModelsTool = tool({
        description:
          "设置当前剧本草稿依赖的 chat 模型列表（整组替换）。ref 格式为 modelId@providerCode。",
        inputSchema: z.object({
          modelRefs: z.array(z.string().min(1)),
        }),
        execute: async ({ modelRefs }) => {
          const groups = await this.#modelService.listModelOptions(
            job.tenantId,
            { modelType: "chat" },
          );
          const available = new Map<string, PlaybookModelBinding>();
          for (const g of groups) {
            for (const m of g.models) {
              const alias = formatPlaybookModelAlias(m.modelId, g.providerCode);
              available.set(alias, {
                alias,
                providerId: g.providerId,
                modelId: m.modelId,
                providerCode: g.providerCode,
                providerName: g.providerName,
                modelName: m.name,
              });
            }
          }
          const valid: PlaybookModelBinding[] = [];
          const seen = new Set<string>();
          for (const ref of modelRefs) {
            const trimmed = ref.trim();
            if (!trimmed || seen.has(trimmed)) continue;
            const match = available.get(trimmed);
            if (!match) continue;
            seen.add(trimmed);
            valid.push(match);
          }
          draftModels = valid;
          return { updated: true, count: draftModels.length };
        },
      });
      const setPlaybooksTool = tool({
        description:
          "设置当前剧本草稿依赖的子剧本列表（整组替换，发布时才会正式锁版）。alias 通常使用子剧本 code。",
        inputSchema: z.object({
          playbooks: z.array(
            z.object({
              alias: z.string().min(1),
              playbookId: z.string().min(1),
              playbookCode: z.string().min(1),
              playbookName: z.string().min(1),
              playbookVersionId: z.string().min(1),
              playbookVersion: z.number().int().positive(),
            }),
          ),
        }),
        execute: async ({ playbooks }) => {
          const valid: PlaybookDependencyBinding[] = [];
          const notes: string[] = [];
          for (const binding of playbooks) {
            const detail = await this.#playbookService.getPlaybookDetail(
              job.tenantId,
              binding.playbookId,
            );
            const ver = detail.versions.find(
              (v) => v.id === binding.playbookVersionId,
            );
            if (!ver || detail.status !== "published") continue;
            valid.push(binding);
            notes.push(
              `- child playbook alias="${binding.alias}" (${binding.playbookName}) input=${JSON.stringify(ver.design.inputSchema)} output=${JSON.stringify(ver.design.outputSchema)}`,
            );
          }
          draftPlaybooks = valid;
          playbookSchemasNote.length = 0;
          playbookSchemasNote.push(...notes);
          return { updated: true, count: draftPlaybooks.length };
        },
      });
      const setConnectorsTool = tool({
        description:
          "设置当前剧本草稿依赖的连接器列表（整组替换，发布时才会正式锁版）。alias 通常使用连接器 code。",
        inputSchema: z.object({
          connectors: z.array(
            z.object({
              alias: z.string().min(1),
              connectorId: z.string().min(1),
              connectorCode: z.string().min(1),
              connectorName: z.string().min(1),
              connectorVersionId: z.string().min(1),
              connectorVersion: z.number().int().positive(),
            }),
          ),
        }),
        execute: async ({ connectors }) => {
          const valid: PlaybookConnectorBinding[] = [];
          const notes: string[] = [];
          for (const binding of connectors) {
            const detail = await this.#connectorService.getConnectorDetail(
              job.tenantId,
              binding.connectorId,
            );
            const ver = detail.versions.find(
              (v) => v.id === binding.connectorVersionId,
            );
            if (!ver || detail.status !== "enabled") {
              continue;
            }
            valid.push(binding);
            notes.push(
              `- alias="${binding.alias}" (${binding.connectorName}) schemas=${JSON.stringify(ver.schemas)}`,
            );
          }
          draftConnectors = valid;
          connectorSchemasNote.length = 0;
          connectorSchemasNote.push(...notes);
          return { updated: true, count: draftConnectors.length };
        },
      });
      await generateText({
        model: languageModel,
        abortSignal: signal,
        system:
          "请检查以下剧本需求文档是否需要调用外部连接器、已有已发布子剧本或租户 chat 模型。如果需要连接器，先调用 search_connectors 再调用 set_connectors；如果需要子剧本，先调用 search_playbooks 再调用 set_playbooks；如果需要模型推理，先调用 search_models 再调用 set_models；如果都不需要，直接回复「无需依赖」。",
        prompt: `剧本名称：${meta.name}\n需求文档：\n${requirements}`,
        tools: {
          search_connectors: searchConnectorsTool,
          set_connectors: setConnectorsTool,
          search_playbooks: searchPlaybooksTool,
          set_playbooks: setPlaybooksTool,
          search_models: searchModelsTool,
          set_models: setModelsTool,
        },
        stopWhen: stepCountIs(5),
      });
      if (draftConnectors.length > 0) {
        addEvent(
          "design",
          "ok",
          `已设置依赖连接器：${draftConnectors.map((b) => b.connectorCode).join("、")}`,
        );
      }
      if (draftPlaybooks.length > 0) {
        addEvent(
          "design",
          "ok",
          `已设置子剧本依赖：${draftPlaybooks.map((b) => b.playbookCode).join("、")}`,
        );
      }
      if (draftModels.length > 0) {
        addEvent(
          "design",
          "ok",
          `已设置模型依赖：${draftModels.map((b) => b.alias).join("、")}`,
        );
      }

      const allDependencyNotes = [
        ...connectorSchemasNote,
        ...playbookSchemasNote,
      ];
      const designHintParts = [
        allDependencyNotes.length > 0
          ? `若本剧本直接复用以下连接器或子剧本，请尽量对齐它们的真实输入/输出 Schema，不要凭空添加多余包装字段：\n${allDependencyNotes.join("\n")}`
          : "",
        "仅针对输出可确定、有明确依据的场景生成测试用例；若预期输出依赖未提供示例的外部实时响应或无法避免猜测，允许返回空数组 []，不要强行编造字面量。",
      ].filter(Boolean);
      const designRes = await this.#playbookAi.generateDesign(job.tenantId, {
        sop: requirements,
        model: modelRef,
        defaultModel: modelRef,
        feedback: designHintParts.join("\n\n"),
      });
      let testCases = designRes.testCases;
      const diagram = designRes.diagram;
      setStage("design", {
        status: "passed",
        liveText: undefined,
        output: {
          type: "spec",
          inputSchema: designRes.inputSchema,
          outputSchema: designRes.outputSchema,
          testCases,
        },
      });
      addEvent("design", "ok", "设计完成");
      await this.#playbookService.updateDraft(
        job.tenantId,
        job.targetId,
        job.createdBy,
        {
          requirements,
          design: {
            inputSchema: designRes.inputSchema,
            outputSchema: designRes.outputSchema,
            diagram,
            dependencies: {
              connectors: draftConnectors,
              playbooks: draftPlaybooks,
              models: draftModels,
            },
          },
          testCases,
        },
      );
      await this.#playbookService.confirmStage(
        job.tenantId,
        job.targetId,
        "design",
        job.createdBy,
      );

      // Stage 3: Develop Code (using real execute contract + bound dependencies + reviewed flowchart)
      await assertNotAborted();
      setStage("develop", { status: "running", liveText: "开发中…" });
      addEvent("develop", "info", "开始生成代码");
      await flush("running");
      const boundParts: string[] = [];
      if (draftConnectors.length > 0) {
        boundParts.push(
          `已配置的依赖连接器（必须通过 ctx.connector(alias).call(params) 调用）：\n${
            connectorSchemasNote.length > 0
              ? connectorSchemasNote.join("\n")
              : draftConnectors
                  .map((b) => `- alias="${b.alias}" (${b.connectorName})`)
                  .join("\n")
          }`,
        );
      }
      if (draftPlaybooks.length > 0) {
        boundParts.push(
          `已配置的子剧本依赖（必须通过 ctx.playbook(alias).call(input) 调用）：\n${
            playbookSchemasNote.length > 0
              ? playbookSchemasNote.join("\n")
              : draftPlaybooks
                  .map((b) => `- alias="${b.alias}" (${b.playbookName})`)
                  .join("\n")
          }`,
        );
      }
      if (draftModels.length > 0) {
        boundParts.push(
          `已配置的模型依赖（必须通过 ctx.model(ref).chat({ prompt, system?, outputSchema? }) 调用）：\n${draftModels
            .map(
              (m) =>
                `- ref="${m.alias}" (${m.modelName ?? m.modelId}，供应商：${m.providerName ?? m.providerCode ?? ""})`,
            )
            .join("\n")}`,
        );
      }
      const boundSummary =
        boundParts.length > 0
          ? boundParts.join("\n\n")
          : "当前剧本未依赖任何外部连接器、子剧本或模型。";
      const diagramText = formatDiagramSection(diagram);
      const diagramSection = diagramText ? `\n\n${diagramText}` : "";
      const codeGen = await generateText({
        model: languageModel,
        abortSignal: signal,
        system: `你是 Playcraft 的 TypeScript 剧本代码生成专家。
必须严格遵守以下运行契约：
1. 唯一入口函数：\`export async function execute(input, ctx)\`（禁止写成 run）
2. 禁止使用 fetch / http / https / net / tls / WebSocket / XMLHttpRequest / EventSource 等直接网络请求
3. 禁止虚构 \`ctx.redact\`、\`ctx.http\` 等未声明的 API
4. 只输出可直接执行的 TypeScript 源码，禁止输出 Markdown 代码围栏或多余说明

${PLAYBOOK_CONTEXT_CONTRACT}`,
        prompt: `需求文档：\n${requirements}${diagramSection}\n\n${boundSummary}\n\n输入 Schema：\n${JSON.stringify(designRes.inputSchema, null, 2)}\n\n输出 Schema：\n${JSON.stringify(designRes.outputSchema, null, 2)}\n\n参考测试用例：\n${JSON.stringify(testCases, null, 2)}`,
      });
      let currentCode = stripCodeFence(codeGen.text);
      setStage("develop", {
        status: "passed",
        liveText: undefined,
        output: { type: "code", content: currentCode },
      });
      addEvent("develop", "ok", "代码开发完成");

      // Stage 4: Test with up to 3 auto-repair rounds
      await assertNotAborted();
      setStage("test", { status: "running", liveText: "测试中…" });
      addEvent("test", "info", "开始执行静态检查与测试用例");
      await flush("running");

      const runTest = async (codeToCheck: string) => {
        const res = await this.#playbookService.testDraft(
          job.tenantId,
          job.targetId,
          {
            code: codeToCheck,
            inputSchema: designRes.inputSchema,
            outputSchema: designRes.outputSchema,
            testCases,
          },
          job.createdBy,
        );
        if (!res.staticCheck.ok) {
          return {
            ok: false,
            kind: "static" as const,
            summary: res.staticCheck.issues
              .filter((i) => i.severity === "error")
              .map((i) => `[${i.rule}] ${i.message}`)
              .join("\n"),
            firstError:
              res.staticCheck.issues[0]?.message ?? "生成的代码未通过静态检查",
          };
        }
        const failedCases = res.testResults.filter((c) => !c.passed);
        if (failedCases.length > 0) {
          const lines = failedCases.map((c) => {
            const diff = `期望 ${JSON.stringify(c.expectedOutput)}，实际 ${JSON.stringify(c.actualOutput)}`;
            return c.errorMessage
              ? `用例「${c.name}」执行失败：${c.errorMessage}（${diff}）`
              : `用例「${c.name}」输出不一致（${diff}）`;
          });
          return {
            ok: false,
            kind: "test" as const,
            summary: lines.join("\n"),
            firstError: lines[0] ?? "测试用例未通过",
          };
        }
        return { ok: true as const };
      };

      await this.#playbookService.updateDraft(
        job.tenantId,
        job.targetId,
        job.createdBy,
        { develop: { code: currentCode } },
      );

      let lastFailure = "";
      let verified = false;
      for (let attempt = 0; attempt <= MAX_AUTO_REPAIR_ATTEMPTS; attempt++) {
        await assertNotAborted();
        const check = await runTest(currentCode);
        if (check.ok) {
          addEvent("test", "ok", "静态检查通过");
          addEvent(
            "test",
            testCases.length > 0 ? "ok" : "info",
            testCases.length > 0
              ? "全部测试用例通过"
              : "未配置测试用例，仅执行编译与静态检查并视为通过",
          );
          verified = true;
          break;
        }
        lastFailure = check.firstError;
        addEvent("test", "err", check.firstError);
        if (attempt === MAX_AUTO_REPAIR_ATTEMPTS) {
          break;
        }

        // Generalized root-cause triage for test mismatches (never bypasses static checks)
        let action: "fix_code" | "revise_test" = "fix_code";
        let triageReason = "";
        if (check.kind === "test") {
          try {
            const triageRes = await generateText({
              model: languageModel,
              abortSignal: signal,
              system: `你是 Playcraft 的校验失败归因助手。请严格判断本次失败的根因，只输出合法 JSON 对象（不要 Markdown 围栏）：
{ "action": "fix_code" | "revise_test", "reason": "不超过 40 字的简短原因" }
判定标准：
- 默认选 "fix_code"：运行报错、违反需求文档或 Schema 契约、逻辑缺陷时必须修代码。
- 仅当代码严格符合需求文档与已声明的外部契约，且失败明显是因为测试用例自身的预期输出缺乏依据/属于猜测时，才选 "revise_test"。严禁为了掩盖代码错误而修改测试用例。`,
              prompt: `需求文档：\n${requirements}\n\n${boundSummary}\n\n当前代码：\n${currentCode}\n\n失败详情：\n${check.summary}`,
            });
            const parsed = parseJsonObjectFromModel(
              triageRes.text,
              "校验归因结果",
            ) as { action?: unknown; reason?: unknown } | null;
            if (parsed?.action === "revise_test") {
              action = "revise_test";
              triageReason =
                typeof parsed.reason === "string" ? parsed.reason.trim() : "";
            }
          } catch {
            action = "fix_code";
          }
        }

        if (action === "revise_test") {
          setStage("test", { liveText: "修正测试用例…" });
          addEvent(
            "test",
            "info",
            triageReason
              ? `已修正缺乏依据的测试用例：${triageReason}`
              : "已修正缺乏依据的测试用例",
          );
          await flush("running");
          const revised = await this.#playbookAi.generateTestCases(
            job.tenantId,
            {
              sop: requirements,
              inputSchema: designRes.inputSchema,
              outputSchema: designRes.outputSchema,
              model: modelRef,
              defaultModel: modelRef,
              existingTestCases: testCases,
              feedback: `以下用例在严格遵循需求文档与外部契约的运行结果下出现差异：\n${check.summary}\n归因：${triageReason}\n请仅修正预期输出缺乏依据的用例，或移除无法确定预期值的用例（允许返回空数组 []）。`,
            },
          );
          testCases = revised.testCases;
          await this.#playbookService.updateDraft(
            job.tenantId,
            job.targetId,
            job.createdBy,
            { testCases },
          );
          setStage("design", {
            output: {
              type: "spec",
              inputSchema: designRes.inputSchema,
              outputSchema: designRes.outputSchema,
              testCases,
            },
          });
          setStage("test", { liveText: "重新测试中…" });
          await flush("running");
          continue;
        }

        setStage("test", { liveText: "自动修复中…" });
        addEvent("test", "info", "正在根据报错自动修复代码");
        await flush("running");
        const repaired = await this.#playbookAi.refineCode(job.tenantId, {
          code: currentCode,
          sop: requirements,
          inputSchema: designRes.inputSchema,
          outputSchema: designRes.outputSchema,
          instruction: `${boundSummary}\n\n请修复以下${check.kind === "static" ? "静态检查错误" : "测试用例未通过问题"}，确保入口函数为 export async function execute(input, ctx)，只返回完整修复后的 TypeScript 源码：\n${check.summary}`,
          model: modelRef,
        });
        currentCode = repaired.sourceCode;
        await this.#playbookService.updateDraft(
          job.tenantId,
          job.targetId,
          job.createdBy,
          { develop: { code: currentCode } },
        );
        setStage("develop", { output: { type: "code", content: currentCode } });
        setStage("test", { liveText: "重新测试中…" });
        addEvent("test", "info", "已更新代码，重新执行测试");
        await flush("running");
      }

      if (!verified) {
        const failReason = lastFailure || "测试未通过";
        const failSummary = await this.#summarizeFailure(
          job.tenantId,
          modelRef,
          "剧本",
          meta,
          failReason,
        );
        setStage("test", {
          status: "failed",
          liveText: undefined,
          output: { type: "markdown", content: failSummary },
        });
        await flush("failed", failReason);
        return;
      }

      // Confirm develop stage and re-run test report on final snapshot so all 4 gates are passed
      await this.#playbookService.confirmStage(
        job.tenantId,
        job.targetId,
        "develop",
        job.createdBy,
      );
      await this.#playbookService.testDraft(
        job.tenantId,
        job.targetId,
        undefined,
        job.createdBy,
      );
      setStage("test", { status: "passed", liveText: undefined });

      // Stage 5: Release (auto-publish + AI summary)
      await assertNotAborted();
      setStage("release", { status: "running", liveText: "发布中…" });
      await flush("running");
      await assertNotAborted();
      await this.#playbookService.publishPlaybook(
        job.tenantId,
        job.targetId,
        job.createdBy,
        { changelog: "智能构建发布" },
      );
      let finalizeSummary = "";
      try {
        const sumRes = await generateText({
          model: languageModel,
          abortSignal: signal,
          system:
            "你是 Playcraft 助手。请用 2-3 句简明、口语化的中文总结刚刚构建并发布的剧本：它能解决什么问题、需要传入什么、会输出什么。不要使用套话，不要输出标题。",
          prompt: `剧本名称：${meta.name}\n描述：${meta.description || "（未填写）"}\n需求文档：\n${requirements.slice(0, 1200)}\n输入 Schema：${JSON.stringify(designRes.inputSchema)}\n输出 Schema：${JSON.stringify(designRes.outputSchema)}`,
        });
        finalizeSummary = sumRes.text.trim();
      } catch {
        // Non-fatal: already published
      }
      setStage("release", {
        status: "passed",
        liveText: undefined,
        ...(finalizeSummary
          ? { output: { type: "markdown", content: finalizeSummary } }
          : {}),
      });
      addEvent("release", "ok", "已发布为正式版本");
      await flush("succeeded", null);
    } catch (error) {
      if (
        signal.aborted ||
        (error instanceof Error && error.message === "CANCELLED")
      ) {
        return;
      }
      const msg = extractStreamErrorMessage(error);
      const runningStage = stages.find((s) => s.status === "running");
      if (runningStage) {
        runningStage.status = "failed";
        runningStage.liveText = undefined;
        runningStage.events = [
          ...(runningStage.events ?? []),
          { kind: "err", text: msg },
        ];
        if (job.model) {
          const failSummary = await this.#summarizeFailure(
            job.tenantId,
            job.model,
            "剧本",
            meta,
            msg,
            signal,
          );
          runningStage.output = { type: "markdown", content: failSummary };
        }
      }
      try {
        await flush("failed", msg);
      } catch (flushErr) {
        if (flushErr instanceof Error && flushErr.message === "CANCELLED") {
          return;
        }
        throw flushErr;
      }
    }
  }

  async #runConnectorJob(
    job: AgentBuildJobRecord,
    meta: {
      name: string;
      code: string;
      description: string;
      previousFailure?: string;
    },
    signal: AbortSignal,
  ): Promise<void> {
    const { stages, addEvent, setStage, flush, assertActive } =
      this.#createStageUpdater(job, signal);
    const assertNotAborted = assertActive;

    try {
      await flush("running");
      const modelRef = job.model ?? (await this.#resolveModel(job.tenantId));
      const { languageModel } = await this.#modelService.resolveLanguageModel(
        job.tenantId,
        modelRef.providerId,
        modelRef.modelId,
      );

      // Stage 1: Parse
      await assertNotAborted();
      setStage("parse", { status: "running", liveText: "解析中…" });
      addEvent("parse", "info", "开始生成连接器配置");
      await flush("running");

      const system = `你是 Playcraft 的 HTTP 连接器配置生成助手。
根据用户的描述（可能含 cURL 或接口文档）以及补充问答，生成一个完整的连接器草稿 JSON。
不要输出 Markdown 代码块，只输出合法 JSON 对象，结构如下：
{
  "config": {
    "method": "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    "url": "https://example.com/api/...",
    "headers": [{ "key": "Authorization", "value": "Bearer {{token}}", "enabled": true }],
    "query": [{ "key": "param", "value": "{{param}}", "enabled": true }],
    "bodyType": "none" | "json" | "form" | "raw",
    "body": "",
    "timeoutMs": 15000
  },
  "schemas": {
    "input": { "type": "object", "properties": {}, "required": [] },
    "output": { "type": "json" | "text" | "binary", "schema": { "type": "object", "properties": {} } }
  }
}
规则：
- 遇到任何鉴权 Token/API Key/Secret，一律使用 {{token}} 或 {{apiKey}} 等占位符，并在 schemas.input.properties 中声明为 string 类型参数；禁止硬编码真实密钥。
- 若 method 为 GET，bodyType 设为 "none"，body 设为空字符串。
- timeoutMs 默认 15000。`;

      const prompt = [
        `连接器名称：${meta.name}`,
        `连接器编码：${meta.code}`,
        `描述：${meta.description || "（未填写）"}`,
        meta.previousFailure
          ? `上次构建失败原因总结（请重点规避并解决）：\n${meta.previousFailure}`
          : "",
        `补充问答：\n${formatClarificationsText(job.clarifications)}`,
      ]
        .filter(Boolean)
        .join("\n");

      const genRes = await generateText({
        model: languageModel,
        abortSignal: signal,
        system,
        prompt,
      });
      const parsedObj = parseJsonObjectFromModel(
        genRes.text,
        "连接器配置草稿",
      ) as Partial<ConnectorDraft> | null;
      if (!parsedObj?.config || !parsedObj?.schemas) {
        throw new Error("模型未返回合法的连接器配置结构");
      }
      const draft: ConnectorDraft = {
        config: parsedObj.config as HttpConnectorConfig,
        schemas: parsedObj.schemas,
      };
      setStage("parse", {
        status: "passed",
        liveText: undefined,
        output: { type: "connector", draft },
      });
      addEvent("parse", "ok", "连接器配置生成完成");

      // Stage 2: Validate
      await assertNotAborted();
      setStage("validate", { status: "running", liveText: "校验中…" });
      await flush("running");
      validateConnectorDraft(draft);
      await this.#connectorService.updateConnector(
        job.tenantId,
        job.targetId,
        job.createdBy,
        { draft },
      );
      setStage("validate", { status: "passed", liveText: undefined });
      addEvent("validate", "ok", "配置结构校验通过");

      // Stage 3: Connectivity Test
      await assertNotAborted();
      setStage("test", { status: "running", liveText: "测试中…" });
      await flush("running");
      if (hasUnresolvedPlaceholders(draft.config)) {
        setStage("test", { status: "skipped", liveText: undefined });
        addEvent("test", "info", "包含鉴权或动态参数占位符，跳过自动连通测试");
      } else {
        const testRes = await this.#connectorService.testConnector(
          job.tenantId,
          job.targetId,
          { config: draft.config, params: {} },
        );
        if (!testRes.ok) {
          const err = testRes.message ?? `HTTP ${testRes.status ?? "ERR"}`;
          const failSummary = await this.#summarizeFailure(
            job.tenantId,
            modelRef,
            "连接器",
            meta,
            `连通测试未通过：${err}`,
          );
          setStage("test", {
            status: "failed",
            liveText: undefined,
            output: { type: "markdown", content: failSummary },
          });
          addEvent("test", "err", `连通测试未通过：${err}`);
          await flush("failed", `连通测试未通过：${err}`);
          return;
        }
        setStage("test", { status: "passed", liveText: undefined });
        addEvent("test", "ok", "连通测试通过");
      }

      // Stage 4: Finalize (auto-publish & enable + AI summary)
      await assertNotAborted();
      setStage("finalize", { status: "running", liveText: "启用中…" });
      await flush("running");
      await this.#connectorService.publishConnector(
        job.tenantId,
        job.targetId,
        job.createdBy,
        "智能构建发布并启用",
      );
      await this.#connectorService.updateConnector(
        job.tenantId,
        job.targetId,
        job.createdBy,
        { status: "enabled" },
      );
      let connectorSummary = "";
      try {
        const hasPlaceholder = hasUnresolvedPlaceholders(draft.config);
        const sumRes = await generateText({
          model: languageModel,
          abortSignal: signal,
          system:
            "你是 Playcraft 助手。请用 2-3 句简明、口语化的中文总结刚刚构建并启用的连接器：它接入什么接口、需要传入哪些参数，以及如果有待填鉴权占位符请顺带提醒。不要使用套话，不要输出标题。",
          prompt: `连接器名称：${meta.name}\n描述：${meta.description || "（未填写）"}\n配置：${JSON.stringify(draft.config)}\n输入 Schema：${JSON.stringify(draft.schemas.input)}\n存在待填占位符：${hasPlaceholder ? "是" : "否"}`,
        });
        connectorSummary = sumRes.text.trim();
      } catch {
        // Non-fatal: already published
      }
      setStage("finalize", {
        status: "passed",
        liveText: undefined,
        ...(connectorSummary
          ? { output: { type: "markdown", content: connectorSummary } }
          : {}),
      });
      addEvent("finalize", "ok", "已发布并启用连接器");
      await flush("succeeded", null);
    } catch (error) {
      if (
        signal.aborted ||
        (error instanceof Error && error.message === "CANCELLED")
      ) {
        return;
      }
      const msg = extractStreamErrorMessage(error);
      const runningStage = stages.find((s) => s.status === "running");
      if (runningStage) {
        runningStage.status = "failed";
        runningStage.liveText = undefined;
        runningStage.events = [
          ...(runningStage.events ?? []),
          { kind: "err", text: msg },
        ];
      }
      try {
        await flush("failed", msg);
      } catch (flushErr) {
        if (flushErr instanceof Error && flushErr.message === "CANCELLED") {
          return;
        }
        throw flushErr;
      }
    }
  }
}
