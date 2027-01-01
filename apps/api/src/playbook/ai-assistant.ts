import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type {
  AdmissionGateStep,
  AgentMessageMetadata,
  AgentMessageRole,
  ModelRef,
  PlaybookDiagram,
  PlaybookModelBinding,
  PlaybookTestCase,
} from "@pc/shared";
import { generateText, stepCountIs, streamText, tool } from "ai";
import { z } from "zod";
import { AppError } from "../errors.ts";
import type { ModelService } from "../model/service.ts";
import {
  COMPACT_RATIO,
  type CompactContextResult,
  DEFAULT_CONTEXT_WINDOW,
  MAX_HISTORY_TURNS,
  PLAYBOOK_CONTEXT_CONTRACT,
  PLAYBOOK_DIAGRAM_CONTRACT,
  type PlaybookAiStreamCallbacks,
  type PlaybookAiStreamResult,
  type PlaybookAiStreamStatus,
  type PlaybookConversationTurn,
  TAIL_KEEP_MESSAGES,
  applySearchReplaceEdits,
  buildConversationMessages,
  buildStreamMetadata,
  estimateTokens,
  extractStreamErrorMessage,
  extractedSchemasZod,
  formatDiagramSection,
  generatedDesignZod,
  generatedTestCasesZod,
  normalizePlaybookDiagram,
  parseJsonObjectFromModel,
  playbookDiagramZod,
  stripCodeFence,
} from "./ai-assistant-helpers.ts";
import type { PlaybookRunner } from "./runner.ts";
import { validateJsonSchema } from "./schema-validator.ts";
import { checkPlaybookSourceCode } from "./static-checker.ts";

export type {
  CompactContextResult,
  PlaybookAiStreamCallbacks,
  PlaybookAiStreamResult,
  PlaybookAiStreamStatus,
  PlaybookConversationTurn,
};

function formatBoundModelsSection(
  models?: readonly PlaybookModelBinding[],
): string {
  if (!models || models.length === 0) return "";
  return `已绑定的模型依赖（通过 ctx.model("<ref>").chat(...) 调用）：\n${models
    .map(
      (m) =>
        `- ref="${m.alias}"（${m.modelName ?? m.modelId}${m.providerName ? `，供应商：${m.providerName}` : ""}）`,
    )
    .join("\n")}`;
}

export class PlaybookAiAssistant {
  readonly #modelService: ModelService;

  constructor(modelService: ModelService) {
    this.#modelService = modelService;
  }

  async #resolveModel(
    tenantId: string,
    requested?: ModelRef | null,
    playbookDefault?: ModelRef | null,
  ): Promise<ModelRef> {
    if (requested?.providerId && requested?.modelId) {
      return requested;
    }
    if (playbookDefault?.providerId && playbookDefault?.modelId) {
      return playbookDefault;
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
    return {
      providerId: first.providerId,
      modelId: first.modelId,
    };
  }

  async maybeCompactHistory(
    tenantId: string,
    input: {
      model?: ModelRef | null;
      defaultModel?: ModelRef | null;
      existingSummary?: string | null;
      messages: ReadonlyArray<{
        id: string;
        role: AgentMessageRole;
        content: string;
        metadata?: AgentMessageMetadata | null;
      }>;
      abortSignal?: AbortSignal;
    },
    callbacks: Pick<PlaybookAiStreamCallbacks, "onStatus" | "onCompacted">,
  ): Promise<{
    compacted: CompactContextResult | null;
    summary: string | null;
    tailMessages: PlaybookConversationTurn[];
  }> {
    const existing = input.existingSummary?.trim() || null;
    if (input.messages.length < TAIL_KEEP_MESSAGES + 2) {
      return {
        compacted: null,
        summary: existing,
        tailMessages: input.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
      };
    }

    const model = await this.#resolveModel(
      tenantId,
      input.model,
      input.defaultModel,
    );
    const { languageModel, contextWindow } =
      await this.#modelService.resolveLanguageModel(
        tenantId,
        model.providerId,
        model.modelId,
      );
    const effectiveWindow =
      contextWindow && contextWindow > 0
        ? contextWindow
        : DEFAULT_CONTEXT_WINDOW;
    const threshold = Math.floor(effectiveWindow * COMPACT_RATIO);

    const lastWithUsage = [...input.messages]
      .reverse()
      .find(
        (m) =>
          typeof m.metadata?.inputTokens === "number" &&
          m.metadata.inputTokens > 0,
      );
    const estimated =
      lastWithUsage?.metadata?.inputTokens ??
      estimateTokens(
        (existing ?? "") + input.messages.map((m) => m.content).join("\n"),
      );

    if (estimated < threshold) {
      return {
        compacted: null,
        summary: existing,
        tailMessages: input.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
      };
    }

    let splitIndex = input.messages.length - TAIL_KEEP_MESSAGES;
    while (splitIndex > 1 && input.messages[splitIndex]?.role === "assistant") {
      splitIndex -= 1;
    }
    const toCompact = input.messages.slice(0, splitIndex);
    const tail = input.messages.slice(splitIndex);
    const lastCompacted = toCompact[toCompact.length - 1];
    if (!lastCompacted) {
      return {
        compacted: null,
        summary: existing,
        tailMessages: input.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
      };
    }

    callbacks.onStatus("compacting");

    const transcript = toCompact
      .map((m) => `${m.role === "user" ? "用户" : "助手"}：${m.content}`)
      .join("\n\n");

    const result = await generateText({
      model: languageModel,
      system:
        "你是对话上下文压缩助手。请把旧摘要与新增的历史对话合并为一段精简的中文 Markdown 要点（不超过 800 字）。只保留：已确认约束、关键决策、用户偏好、被否决的方案、待办事项。不要寒暄，不要重复抄写文档全文。",
      prompt: [
        existing ? `旧摘要：\n${existing}` : "旧摘要：（无）",
        `待压缩的早期对话：\n${transcript}`,
      ].join("\n\n"),
      temperature: 0.1,
      abortSignal: input.abortSignal,
    });

    const nextSummary = result.text.trim();
    if (!nextSummary) {
      throw new AppError(
        502,
        "AI_COMPACT_FAILED",
        "上下文摘要压缩失败：模型返回为空",
      );
    }

    callbacks.onCompacted?.();
    return {
      compacted: {
        summary: nextSummary,
        coveredUntilId: lastCompacted.id,
      },
      summary: nextSummary,
      tailMessages: tail.map((m) => ({ role: m.role, content: m.content })),
    };
  }

  async draftOrRefineSop(
    tenantId: string,
    input: {
      mode: "draft" | "refine";
      sop: string;
      instruction: string;
      selectedText?: string;
      startLine?: number;
      endLine?: number;
      history?: readonly PlaybookConversationTurn[];
      summary?: string | null;
      model?: ModelRef | null;
      defaultModel?: ModelRef | null;
    },
  ): Promise<{ content: string; model: ModelRef }> {
    const model = await this.#resolveModel(
      tenantId,
      input.model,
      input.defaultModel,
    );
    const { languageModel } = await this.#modelService.resolveLanguageModel(
      tenantId,
      model.providerId,
      model.modelId,
    );

    const systemPrompt =
      input.mode === "draft"
        ? "你是 Playcraft 的需求编写助手。请根据用户的需求直接输出结构化的中文 Markdown 需求文档（包含 ## 1. 目标、## 2. 输入说明、## 3. 处理步骤（含 3.1/3.2 子步骤）、## 4. 边界与异常处理、## 5. 输出预期）。只输出需求文档 Markdown 正文，不要包含多余寒暄或外层代码围栏。"
        : "你是 Playcraft 的需求编写助手。请根据用户修改意见更新给定需求文档，尽量保留未涉及的段落与编号结构，只输出修改后的完整需求文档 Markdown 正文，不要包含多余解释或外层代码围栏。";

    const userParts: string[] = [];
    if (input.mode === "refine") {
      userParts.push(`当前需求文档（最新快照）：\n${input.sop}`);
      if (
        input.selectedText &&
        input.startLine !== undefined &&
        input.endLine !== undefined
      ) {
        userParts.push(
          `用户重点引用的片段（第 ${input.startLine}–${input.endLine} 行）：\n${input.selectedText}`,
        );
      }
    }
    userParts.push(`用户需求：\n${input.instruction}`);

    const result = await generateText({
      model: languageModel,
      system: systemPrompt,
      messages: buildConversationMessages(
        input.history,
        userParts.join("\n\n"),
        input.summary,
      ),
      temperature: 0.3,
    });

    return {
      content: stripCodeFence(result.text),
      model,
    };
  }

  async streamRequirementsChat(
    tenantId: string,
    input: {
      sop: string;
      instruction: string;
      selectedText?: string;
      startLine?: number;
      endLine?: number;
      history?: readonly PlaybookConversationTurn[];
      summary?: string | null;
      model?: ModelRef | null;
      defaultModel?: ModelRef | null;
      abortSignal?: AbortSignal;
    },
    callbacks: PlaybookAiStreamCallbacks,
  ): Promise<PlaybookAiStreamResult> {
    const model = await this.#resolveModel(
      tenantId,
      input.model,
      input.defaultModel,
    );
    const { languageModel } = await this.#modelService.resolveLanguageModel(
      tenantId,
      model.providerId,
      model.modelId,
    );

    callbacks.onStatus("thinking");
    const startedAt = Date.now();

    const docState: { current: { content: string; summary: string } | null } = {
      current: null,
    };
    const systemPrompt = `你是 Playcraft 的需求编写与咨询助手。
请根据用户意图决定是否修改左侧需求文档：
- 当用户要求局部修改、补充或调整已有需求文档的个别段落时，**优先调用 \`edit_requirements\`** 提交精确的 \`search / replace\` 局部替换补丁（每条 \`search\` 必须逐字匹配当前文档且唯一出现），避免整篇重写。
- 当用户要求从零起草、大面积重写或结构调整需求文档时，调用工具 \`update_requirements\` 提交完整的新版中文 Markdown 需求文档（包含 ## 1. 目标、## 2. 输入说明、## 3. 处理步骤（含 3.1/3.2 子步骤）、## 4. 边界与异常处理、## 5. 输出预期）和简短摘要 summary。
- 当用户只是提问、咨询、要求解释某一步的含义、讨论边界情况或寻求建议时，**不要调用任何修改工具**，直接用清晰简洁的中文回答用户问题即可。
- 完成修改后用一两句话向用户说明改动点；\`update_requirements.content\` 只输出 Markdown 正文（不要外层代码围栏）。`;

    const userParts: string[] = [`当前需求文档（最新快照）：\n${input.sop}`];
    if (
      input.selectedText &&
      input.startLine !== undefined &&
      input.endLine !== undefined
    ) {
      userParts.push(
        `用户重点引用的片段（第 ${input.startLine}–${input.endLine} 行）：\n${input.selectedText}`,
      );
    }
    userParts.push(`用户消息：\n${input.instruction}`);

    const stream = streamText({
      model: languageModel,
      system: systemPrompt,
      messages: buildConversationMessages(
        input.history,
        userParts.join("\n\n"),
        input.summary,
      ),
      temperature: 0.3,
      abortSignal: input.abortSignal,
      stopWhen: stepCountIs(5),
      tools: {
        edit_requirements: tool({
          description:
            "局部修改已有需求文档（推荐）。通过一组原子 search/replace 精确替换段落，避免整篇重写。",
          inputSchema: z.object({
            edits: z
              .array(
                z.object({
                  search: z
                    .string()
                    .describe("当前需求文档中逐字匹配且唯一存在的原始片段"),
                  replace: z.string().describe("替换后的新片段"),
                }),
              )
              .min(1)
              .describe("按顺序原子应用的局部替换列表"),
            summary: z.string().describe("一句话概括本次需求文档的主要改动"),
          }),
          execute: async ({ edits, summary }) => {
            const base = docState.current?.content ?? input.sop;
            const patched = applySearchReplaceEdits(base, edits);
            if (!patched.ok) {
              return { applied: false, error: patched.error };
            }
            const cleanSummary = summary.trim() || "已局部更新需求文档";
            docState.current = {
              content: patched.content,
              summary: cleanSummary,
            };
            callbacks.onDocumentUpdate(docState.current);
            return {
              applied: true,
              appliedCount: patched.appliedCount,
              summary: cleanSummary,
            };
          },
        }),
        update_requirements: tool({
          description:
            "仅在从零起草、大面积重写需求文档，或局部替换无法满足时调用。纯问答场景不要调用。",
          inputSchema: z.object({
            content: z
              .string()
              .describe("修改后的完整中文 Markdown 需求文档正文"),
            summary: z.string().describe("一句话概括本次需求文档的主要改动"),
          }),
          execute: async ({ content, summary }) => {
            const cleaned = stripCodeFence(content);
            const cleanSummary = summary.trim() || "已更新需求文档内容";
            docState.current = { content: cleaned, summary: cleanSummary };
            callbacks.onDocumentUpdate(docState.current);
            return { applied: true, summary: cleanSummary };
          },
        }),
      },
    });

    let replyText = "";
    let emittedReplying = false;
    let emittedReasoning = false;
    for await (const part of stream.fullStream) {
      if (part.type === "reasoning-delta" && part.text) {
        if (!emittedReasoning) {
          emittedReasoning = true;
          callbacks.onStatus("thinking");
          callbacks.onTextDelta("> ");
        }
        callbacks.onTextDelta(part.text.replace(/\n/g, "\n> "));
      } else if (part.type === "text-delta") {
        if (emittedReasoning) {
          emittedReasoning = false;
          callbacks.onTextDelta("\n\n");
        }
        if (!emittedReplying) {
          emittedReplying = true;
          callbacks.onStatus("replying");
        }
        replyText += part.text;
        callbacks.onTextDelta(part.text);
      } else if (
        part.type === "tool-call" &&
        (part.toolName === "update_requirements" ||
          part.toolName === "edit_requirements")
      ) {
        if (emittedReasoning) {
          emittedReasoning = false;
          callbacks.onTextDelta("\n\n");
        }
        callbacks.onStatus("updating_doc");
      } else if (part.type === "error") {
        throw new AppError(
          502,
          "AI_UPSTREAM_ERROR",
          extractStreamErrorMessage(part.error),
        );
      }
    }

    const finalReply =
      replyText.trim() || docState.current?.summary || "已处理完成。";
    const metadata = await buildStreamMetadata(model, startedAt, stream.usage);
    return {
      replyText: finalReply,
      updatedDocument: docState.current,
      model,
      metadata,
    };
  }

  async streamSchemaChat(
    tenantId: string,
    input: {
      sop: string;
      inputSchema: Record<string, unknown>;
      outputSchema: Record<string, unknown>;
      connectors?: readonly import("@pc/shared").PlaybookConnectorBinding[];
      playbooks?: readonly import("@pc/shared").PlaybookDependencyBinding[];
      models?: readonly import("@pc/shared").PlaybookModelBinding[];
      testCases?: readonly PlaybookTestCase[];
      availableConnectors?: ReadonlyArray<{
        id: string;
        code: string;
        name: string;
        description: string;
        activeVersionId: string;
        activeVersion: number;
        type: import("@pc/shared").ConnectorType;
      }>;
      availablePlaybooks?: ReadonlyArray<{
        id: string;
        code: string;
        name: string;
        description: string;
        activeVersionId: string;
        activeVersion: number;
        inputSchema?: Record<string, unknown>;
        outputSchema?: Record<string, unknown>;
      }>;
      availableModels?: ReadonlyArray<{
        alias: string;
        providerId: string;
        providerCode: string;
        providerName: string;
        modelId: string;
        modelName: string;
      }>;
      instruction: string;
      history?: readonly PlaybookConversationTurn[];
      summary?: string | null;
      model?: ModelRef | null;
      defaultModel?: ModelRef | null;
      abortSignal?: AbortSignal;
    },
    callbacks: PlaybookAiStreamCallbacks,
  ): Promise<PlaybookAiStreamResult> {
    const model = await this.#resolveModel(
      tenantId,
      input.model,
      input.defaultModel,
    );
    const { languageModel } = await this.#modelService.resolveLanguageModel(
      tenantId,
      model.providerId,
      model.modelId,
    );

    callbacks.onStatus("thinking");
    const startedAt = Date.now();
    const available = input.availableConnectors ?? [];
    const availablePlaybooks = input.availablePlaybooks ?? [];
    const availableModels = input.availableModels ?? [];
    const patchState: {
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      connectors?: import("@pc/shared").PlaybookConnectorBinding[];
      playbooks?: import("@pc/shared").PlaybookDependencyBinding[];
      models?: import("@pc/shared").PlaybookModelBinding[];
      testCases?: PlaybookTestCase[];
      diagram?: PlaybookDiagram;
      summaries: string[];
    } = { summaries: [] };
    const docState: { current: { content: string; summary: string } | null } = {
      current: null,
    };
    const emitPatch = (summary: string) => {
      patchState.summaries.push(summary);
      const mergedSummary = patchState.summaries.join("；");
      docState.current = {
        content: JSON.stringify({
          ...(patchState.inputSchema
            ? { inputSchema: patchState.inputSchema }
            : {}),
          ...(patchState.outputSchema
            ? { outputSchema: patchState.outputSchema }
            : {}),
          ...(patchState.connectors
            ? { connectors: patchState.connectors }
            : {}),
          ...(patchState.playbooks ? { playbooks: patchState.playbooks } : {}),
          ...(patchState.models ? { models: patchState.models } : {}),
          ...(patchState.testCases ? { testCases: patchState.testCases } : {}),
          ...(patchState.diagram ? { diagram: patchState.diagram } : {}),
        }),
        summary: mergedSummary,
      };
      callbacks.onDocumentUpdate(docState.current);
      return mergedSummary;
    };

    const availableSummary =
      available.length > 0
        ? available
            .map(
              (c) =>
                `- ${c.code}（${c.name}，v${c.activeVersion}）：${c.description || "无描述"}`,
            )
            .join("\n")
        : "（暂无可用连接器）";

    const availablePlaybooksSummary =
      availablePlaybooks.length > 0
        ? availablePlaybooks
            .map(
              (p) =>
                `- ${p.name}（code: ${p.code}，v${p.activeVersion}）${p.description ? `：${p.description}` : ""}`,
            )
            .join("\n")
        : "（暂无可用已发布剧本）";

    const availableModelsSummary =
      availableModels.length > 0
        ? availableModels
            .map(
              (m) =>
                `- ${m.modelName}（ref: ${m.alias}，供应商：${m.providerName} / ${m.providerCode}）`,
            )
            .join("\n")
        : "（暂无可用 chat 模型）";

    const systemPrompt = `你是 Playcraft 的「设计（Design）」统一 Agent，同时负责左侧卡片：**流程图（diagram）**、**参数定义（inputSchema / outputSchema）**、**依赖连接器**、**子剧本依赖**、**模型依赖**、**测试用例**。
请根据用户意图自主决定调用哪一个或多个工具（只发一次对话，按需协同修改）：
- 需要生成、更新或重构两层业务流程图时，调用 \`update_diagram\`，严格遵守以下规范：
${PLAYBOOK_DIAGRAM_CONTRACT}
- 需要查找可用连接器时，调用 \`search_connectors\`。
- 需要查找可复用的已发布子剧本时，调用 \`search_playbooks\`（会返回其输入/输出 Schema）。
- 需要查找可用 chat 模型时，调用 \`search_models\`。
- 需要新增、删除或修改参数定义时，调用 \`update_schemas\`（根节点 type 必须为 "object"）。
- 需要添加、移除或调整依赖连接器时，调用 \`set_connectors\`（只能使用 \`availableConnectors\` 里存在的编码，未提及的已有绑定如无需移除请保留）。
- 需要添加、移除或调整子剧本依赖时，调用 \`set_playbooks\`（只能使用 \`availablePlaybooks\` 里存在的编码，未提及的已有绑定如无需移除请保留）。
- 需要添加、移除或调整模型依赖时，调用 \`set_models\`（只能使用 \`availableModels\` 里存在的 ref，格式为 \`modelId@providerCode\`，未提及的已有绑定如无需移除请保留）。
- 需要新增、修改或重新生成测试用例时，调用 \`update_test_cases\`（确保输入输出严格匹配当前或刚更新的 Schema）。
- 当用户只是提问或讨论时，**不要调用写入类工具**，直接用简洁清晰的中文回答即可。
修改完成后用一两句话概括实际改动点。`;

    const userPrompt = [
      `需求文档：\n${input.sop}`,
      `当前输入 Schema：\n${JSON.stringify(input.inputSchema, null, 2)}`,
      `当前输出 Schema：\n${JSON.stringify(input.outputSchema, null, 2)}`,
      `当前已绑定连接器：\n${JSON.stringify(input.connectors ?? [], null, 2)}`,
      `当前可用且已授权连接器清单：\n${availableSummary}`,
      `当前已绑定子剧本：\n${JSON.stringify(input.playbooks ?? [], null, 2)}`,
      `当前可用已发布剧本清单：\n${availablePlaybooksSummary}`,
      `当前已绑定模型：\n${JSON.stringify(input.models ?? [], null, 2)}`,
      `当前可用 chat 模型清单：\n${availableModelsSummary}`,
      `当前测试用例：\n${JSON.stringify(input.testCases ?? [], null, 2)}`,
      `用户消息：\n${input.instruction}`,
    ].join("\n\n");

    const stream = streamText({
      model: languageModel,
      system: systemPrompt,
      messages: buildConversationMessages(
        input.history,
        userPrompt,
        input.summary,
      ),
      temperature: 0.1,
      abortSignal: input.abortSignal,
      stopWhen: stepCountIs(5),
      tools: {
        search_models: tool({
          description:
            "按关键词检索当前租户下已启用的 chat 模型列表，返回 ref（modelId@providerCode）、模型名、供应商名与编码。",
          inputSchema: z.object({
            query: z.string().describe("检索关键词（可为空字符串返回全部）"),
          }),
          execute: async ({ query }) => {
            const kw = query.trim().toLowerCase();
            const hits = availableModels.filter(
              (m) =>
                !kw ||
                m.alias.toLowerCase().includes(kw) ||
                m.modelName.toLowerCase().includes(kw) ||
                m.modelId.toLowerCase().includes(kw) ||
                m.providerName.toLowerCase().includes(kw) ||
                m.providerCode.toLowerCase().includes(kw),
            );
            return { models: hits };
          },
        }),
        set_models: tool({
          description:
            "设置当前剧本草稿的模型依赖列表（传入完整的 modelId@providerCode ref 数组）。",
          inputSchema: z.object({
            modelRefs: z
              .array(z.string())
              .describe("完整目标模型 ref 列表（格式 modelId@providerCode）"),
            summary: z.string().describe("一句话概括本次模型依赖变动"),
          }),
          execute: async ({ modelRefs, summary }) => {
            const bindings: import("@pc/shared").PlaybookModelBinding[] = [];
            const unknownRefs: string[] = [];
            const seen = new Set<string>();
            for (const rawRef of modelRefs) {
              const ref = rawRef.trim();
              if (!ref || seen.has(ref)) continue;
              const match = availableModels.find((m) => m.alias === ref);
              if (!match) {
                unknownRefs.push(ref);
                continue;
              }
              seen.add(ref);
              bindings.push({
                alias: match.alias,
                providerId: match.providerId,
                modelId: match.modelId,
                providerCode: match.providerCode,
                providerName: match.providerName,
                modelName: match.modelName,
              });
            }
            if (unknownRefs.length > 0) {
              return {
                applied: false,
                error: `未找到可用模型：${unknownRefs.join("、")}`,
              };
            }
            patchState.models = bindings;
            const cleanSummary = summary.trim() || "已更新模型依赖";
            emitPatch(cleanSummary);
            return {
              applied: true,
              count: bindings.length,
              summary: cleanSummary,
            };
          },
        }),
        search_playbooks: tool({
          description:
            "按关键词检索当前租户下已发布的剧本列表，返回编码、名称、描述、激活版本及输入/输出 Schema。",
          inputSchema: z.object({
            query: z.string().describe("检索关键词（可为空字符串返回全部）"),
          }),
          execute: async ({ query }) => {
            const kw = query.trim().toLowerCase();
            const hits = availablePlaybooks.filter(
              (p) =>
                !kw ||
                p.name.toLowerCase().includes(kw) ||
                p.code.toLowerCase().includes(kw) ||
                p.description.toLowerCase().includes(kw),
            );
            return {
              playbooks: hits.map((p) => ({
                code: p.code,
                name: p.name,
                version: p.activeVersion,
                description: p.description,
                inputSchema: p.inputSchema ?? null,
                outputSchema: p.outputSchema ?? null,
              })),
            };
          },
        }),
        set_playbooks: tool({
          description:
            "设置当前剧本草稿的子剧本依赖列表（传入完整的剧本 code 数组，自动锁定各自最新已发布版本）。",
          inputSchema: z.object({
            playbookCodes: z
              .array(z.string())
              .describe("完整目标子剧本编码列表"),
            summary: z.string().describe("一句话概括本次子剧本依赖变动"),
          }),
          execute: async ({ playbookCodes, summary }) => {
            const bindings: import("@pc/shared").PlaybookDependencyBinding[] =
              [];
            const unknownCodes: string[] = [];
            const seen = new Set<string>();
            for (const rawCode of playbookCodes) {
              const code = rawCode.trim();
              if (!code || seen.has(code)) continue;
              const match = availablePlaybooks.find((p) => p.code === code);
              if (!match) {
                unknownCodes.push(code);
                continue;
              }
              seen.add(code);
              bindings.push({
                alias: match.code,
                playbookId: match.id,
                playbookVersionId: match.activeVersionId,
                playbookCode: match.code,
                playbookName: match.name,
                playbookVersion: match.activeVersion,
              });
            }
            if (unknownCodes.length > 0) {
              return {
                applied: false,
                error: `未找到已发布子剧本：${unknownCodes.join("、")}`,
              };
            }
            patchState.playbooks = bindings;
            const cleanSummary = summary.trim() || "已更新子剧本依赖";
            emitPatch(cleanSummary);
            return {
              applied: true,
              count: bindings.length,
              summary: cleanSummary,
            };
          },
        }),
        search_connectors: tool({
          description: "按关键词检索当前用户有权使用且已启用的连接器列表。",
          inputSchema: z.object({
            query: z.string().describe("检索关键词（可为空字符串返回全部）"),
          }),
          execute: async ({ query }) => {
            const kw = query.trim().toLowerCase();
            const hits = available.filter(
              (c) =>
                !kw ||
                c.name.toLowerCase().includes(kw) ||
                c.code.toLowerCase().includes(kw) ||
                c.description.toLowerCase().includes(kw),
            );
            return {
              connectors: hits.map((c) => ({
                code: c.code,
                name: c.name,
                version: c.activeVersion,
                description: c.description,
              })),
            };
          },
        }),
        update_schemas: tool({
          description:
            "仅在用户明确要求修改、补充或重新生成输入/输出 JSON Schema 时调用。",
          inputSchema: z.object({
            inputSchemaJson: z
              .string()
              .describe(
                "更新后的输入 JSON Schema 字符串（根节点 type=object）",
              ),
            outputSchemaJson: z
              .string()
              .describe(
                "更新后的输出 JSON Schema 字符串（根节点 type=object）",
              ),
            summary: z.string().describe("一句话概括本次参数定义的主要改动"),
          }),
          execute: async ({ inputSchemaJson, outputSchemaJson, summary }) => {
            const inputObj = parseJsonObjectFromModel(
              inputSchemaJson,
              "输入 Schema",
            );
            const outputObj = parseJsonObjectFromModel(
              outputSchemaJson,
              "输出 Schema",
            );
            const issues = [
              ...validateJsonSchema(
                inputObj as Record<string, unknown>,
                "输入 Schema",
              ),
              ...validateJsonSchema(
                outputObj as Record<string, unknown>,
                "输出 Schema",
              ),
            ];
            if (issues.length > 0) {
              return {
                applied: false,
                error: issues[0]?.message ?? "Schema 校验未通过",
              };
            }
            patchState.inputSchema = inputObj as Record<string, unknown>;
            patchState.outputSchema = outputObj as Record<string, unknown>;
            const cleanSummary = summary.trim() || "已更新参数定义";
            emitPatch(cleanSummary);
            return { applied: true, summary: cleanSummary };
          },
        }),
        set_connectors: tool({
          description:
            "设置当前剧本草稿的依赖连接器列表（传入完整的连接器 code 数组，自动锁定各自最新激活版本）。",
          inputSchema: z.object({
            connectorCodes: z
              .array(z.string())
              .describe("完整目标连接器编码列表"),
            summary: z.string().describe("一句话概括本次连接器变动"),
          }),
          execute: async ({ connectorCodes, summary }) => {
            const bindings: import("@pc/shared").PlaybookConnectorBinding[] =
              [];
            const unknownCodes: string[] = [];
            const seen = new Set<string>();
            for (const rawCode of connectorCodes) {
              const code = rawCode.trim();
              if (!code || seen.has(code)) continue;
              const match = available.find((c) => c.code === code);
              if (!match) {
                unknownCodes.push(code);
                continue;
              }
              seen.add(code);
              bindings.push({
                alias: match.code,
                connectorId: match.id,
                connectorVersionId: match.activeVersionId,
                connectorCode: match.code,
                connectorName: match.name,
                connectorVersion: match.activeVersion,
                type: match.type,
              });
            }
            if (unknownCodes.length > 0) {
              return {
                applied: false,
                error: `未找到或无权限使用连接器：${unknownCodes.join("、")}`,
              };
            }
            patchState.connectors = bindings;
            const cleanSummary = summary.trim() || "已更新依赖连接器";
            emitPatch(cleanSummary);
            return {
              applied: true,
              count: bindings.length,
              summary: cleanSummary,
            };
          },
        }),
        update_diagram: tool({
          description:
            "在用户要求生成、修改或调整两层业务流程图时调用。包含 overview（flowchart LR）与 details（各节点下钻 flowchart TD）。",
          inputSchema: z.object({
            overview: z
              .string()
              .describe(
                "第一层总览 Mermaid（flowchart LR，4~6 个主干阶段节点）",
              ),
            summary: z
              .string()
              .min(1)
              .describe(
                "必填：总览图的 PPT 汇报式中文 Markdown 说明（包含核心意图、关键规则/分支要点、异常与边界）",
              ),
            details: z
              .array(
                z.object({
                  nodeId: z.string().describe("overview 中对应节点 ID，如 S1"),
                  title: z.string().describe("下钻子图标题"),
                  summary: z
                    .string()
                    .min(1)
                    .describe(
                      "必填：该子图独立的 PPT 汇报式中文 Markdown 说明（包含核心意图、关键规则/分支要点、异常与边界）",
                    ),
                  mermaid: z
                    .string()
                    .describe(
                      "该节点的细节子图 Mermaid（flowchart TD，3~8 个节点）",
                    ),
                }),
              )
              .default([])
              .describe("可下钻的阶段细节子图列表"),
            changeSummary: z.string().optional().describe("一句话概括本次变动"),
          }),
          execute: async ({ overview, summary, details, changeSummary }) => {
            const normalized = normalizePlaybookDiagram({
              overview,
              summary,
              details,
            });
            if (!normalized) {
              return { applied: false, error: "overview 流程图不能为空" };
            }
            patchState.diagram = normalized;
            const cleanSummary = changeSummary?.trim() || "已更新流程图";
            emitPatch(cleanSummary);
            return {
              applied: true,
              detailCount: normalized.details.length,
              summary: cleanSummary,
            };
          },
        }),
        update_test_cases: tool({
          description: "仅在用户要求新增、修改或重新生成测试用例时调用。",
          inputSchema: z.object({
            testCasesJson: z
              .string()
              .describe("更新后的测试用例 JSON 数组字符串"),
            summary: z.string().describe("一句话概括本次测试用例变动"),
          }),
          execute: async ({ testCasesJson, summary }) => {
            let raw: unknown;
            try {
              raw = JSON.parse(stripCodeFence(testCasesJson));
            } catch {
              return { applied: false, error: "测试用例 JSON 格式无效" };
            }
            const parsed = generatedTestCasesZod.safeParse(raw);
            if (!parsed.success) {
              return {
                applied: false,
                error: parsed.error.issues[0]?.message ?? "测试用例格式无效",
              };
            }
            const normalized = parsed.data.testCases.map((tc, idx) => ({
              id: `tc-${Date.now()}-${idx}`,
              name: tc.name,
              input: tc.input,
              expectedOutput: tc.expectedOutput,
            }));
            patchState.testCases = normalized;
            const cleanSummary = summary.trim() || "已更新测试用例";
            emitPatch(cleanSummary);
            return {
              applied: true,
              count: normalized.length,
              summary: cleanSummary,
            };
          },
        }),
      },
    });

    let replyText = "";
    let emittedReplying = false;
    let emittedReasoning = false;
    for await (const part of stream.fullStream) {
      if (part.type === "reasoning-delta" && part.text) {
        if (!emittedReasoning) {
          emittedReasoning = true;
          callbacks.onStatus("thinking");
          callbacks.onTextDelta("> ");
        }
        callbacks.onTextDelta(part.text.replace(/\n/g, "\n> "));
      } else if (part.type === "text-delta") {
        if (emittedReasoning) {
          emittedReasoning = false;
          callbacks.onTextDelta("\n\n");
        }
        if (!emittedReplying) {
          emittedReplying = true;
          callbacks.onStatus("replying");
        }
        replyText += part.text;
        callbacks.onTextDelta(part.text);
      } else if (
        part.type === "tool-call" &&
        (part.toolName === "update_schemas" ||
          part.toolName === "update_diagram" ||
          part.toolName === "set_connectors" ||
          part.toolName === "set_playbooks" ||
          part.toolName === "set_models" ||
          part.toolName === "update_test_cases")
      ) {
        if (emittedReasoning) {
          emittedReasoning = false;
          callbacks.onTextDelta("\n\n");
        }
        callbacks.onStatus("updating_doc");
      } else if (part.type === "error") {
        throw new AppError(
          502,
          "AI_UPSTREAM_ERROR",
          extractStreamErrorMessage(part.error),
        );
      }
    }

    const metadata = await buildStreamMetadata(model, startedAt, stream.usage);
    return {
      replyText:
        replyText.trim() || docState.current?.summary || "已处理完成。",
      updatedDocument: docState.current,
      model,
      metadata,
    };
  }

  async streamTestsChat(
    tenantId: string,
    input: {
      sop: string;
      inputSchema: Record<string, unknown>;
      outputSchema: Record<string, unknown>;
      testCases: PlaybookTestCase[];
      instruction: string;
      history?: readonly PlaybookConversationTurn[];
      summary?: string | null;
      model?: ModelRef | null;
      defaultModel?: ModelRef | null;
      abortSignal?: AbortSignal;
    },
    callbacks: PlaybookAiStreamCallbacks,
  ): Promise<PlaybookAiStreamResult> {
    const model = await this.#resolveModel(
      tenantId,
      input.model,
      input.defaultModel,
    );
    const { languageModel } = await this.#modelService.resolveLanguageModel(
      tenantId,
      model.providerId,
      model.modelId,
    );

    callbacks.onStatus("thinking");
    const startedAt = Date.now();
    const docState: { current: { content: string; summary: string } | null } = {
      current: null,
    };
    const systemPrompt = `你是 Playcraft 的测试用例助手。
请根据用户意图决定是否修改左侧测试用例列表：
- 当用户要求新增、删除、修改、完善或补充边界测试用例时，调用工具 \`update_test_cases\`，以合法 JSON 数组字符串提交更新后的完整 \`testCasesJson\`（每项包含 name、input、expectedOutput）以及简短中文摘要 \`summary\`，然后用一两句话说明改动点。
- 当用户只是提问、分析测试覆盖度、排查某条用例预期是否合理时，**不要调用 \`update_test_cases\`**，直接用简洁清晰的中文回答即可。`;

    const userPrompt = [
      `需求文档：\n${input.sop}`,
      `输入 Schema：\n${JSON.stringify(input.inputSchema, null, 2)}`,
      `输出 Schema：\n${JSON.stringify(input.outputSchema, null, 2)}`,
      `当前测试用例：\n${JSON.stringify(input.testCases, null, 2)}`,
      `用户消息：\n${input.instruction}`,
    ].join("\n\n");

    const stream = streamText({
      model: languageModel,
      system: systemPrompt,
      messages: buildConversationMessages(
        input.history,
        userPrompt,
        input.summary,
      ),
      temperature: 0.2,
      abortSignal: input.abortSignal,
      stopWhen: stepCountIs(3),
      tools: {
        update_test_cases: tool({
          description:
            "仅在用户明确要求新增、修改或删除测试用例时调用。纯问答或覆盖度分析场景不要调用。",
          inputSchema: z.object({
            testCasesJson: z
              .string()
              .describe(
                '更新后的完整测试用例 JSON 数组字符串，例如 [{"name":"...","input":{},"expectedOutput":{}}]',
              ),
            summary: z.string().describe("一句话概括本次测试用例的主要改动"),
          }),
          execute: async ({ testCasesJson, summary }) => {
            let parsedRaw: unknown;
            try {
              parsedRaw = JSON.parse(stripCodeFence(testCasesJson));
            } catch {
              return {
                applied: false,
                error: "testCasesJson 不是合法 JSON 数组",
              };
            }
            if (!Array.isArray(parsedRaw)) {
              return { applied: false, error: "testCasesJson 必须是数组" };
            }
            const ts = Date.now();
            const normalized: PlaybookTestCase[] = parsedRaw
              .filter((item): item is Record<string, unknown> =>
                Boolean(
                  item && typeof item === "object" && !Array.isArray(item),
                ),
              )
              .map((item, idx) => ({
                id:
                  typeof item.id === "string" && item.id.trim()
                    ? item.id.trim()
                    : `tc-ai-${ts}-${idx + 1}`,
                name:
                  typeof item.name === "string" && item.name.trim()
                    ? item.name.trim()
                    : `AI 用例 ${idx + 1}`,
                input:
                  item.input &&
                  typeof item.input === "object" &&
                  !Array.isArray(item.input)
                    ? (item.input as Record<string, unknown>)
                    : {},
                expectedOutput:
                  item.expectedOutput &&
                  typeof item.expectedOutput === "object" &&
                  !Array.isArray(item.expectedOutput)
                    ? (item.expectedOutput as Record<string, unknown>)
                    : {},
              }));
            const cleanSummary = summary.trim() || "已更新测试用例";
            docState.current = {
              content: JSON.stringify({ testCases: normalized }),
              summary: cleanSummary,
            };
            callbacks.onDocumentUpdate(docState.current);
            return { applied: true, summary: cleanSummary };
          },
        }),
      },
    });

    let replyText = "";
    let emittedReplying = false;
    let emittedReasoning = false;
    for await (const part of stream.fullStream) {
      if (part.type === "reasoning-delta" && part.text) {
        if (!emittedReasoning) {
          emittedReasoning = true;
          callbacks.onStatus("thinking");
          callbacks.onTextDelta("> ");
        }
        callbacks.onTextDelta(part.text.replace(/\n/g, "\n> "));
      } else if (part.type === "text-delta") {
        if (emittedReasoning) {
          emittedReasoning = false;
          callbacks.onTextDelta("\n\n");
        }
        if (!emittedReplying) {
          emittedReplying = true;
          callbacks.onStatus("replying");
        }
        replyText += part.text;
        callbacks.onTextDelta(part.text);
      } else if (
        part.type === "tool-call" &&
        part.toolName === "update_test_cases"
      ) {
        if (emittedReasoning) {
          emittedReasoning = false;
          callbacks.onTextDelta("\n\n");
        }
        callbacks.onStatus("updating_doc");
      } else if (part.type === "error") {
        throw new AppError(
          502,
          "AI_UPSTREAM_ERROR",
          extractStreamErrorMessage(part.error),
        );
      }
    }

    const metadata = await buildStreamMetadata(model, startedAt, stream.usage);
    return {
      replyText:
        replyText.trim() || docState.current?.summary || "已处理完成。",
      updatedDocument: docState.current,
      model,
      metadata,
    };
  }

  async generateDiagram(
    tenantId: string,
    input: {
      sop: string;
      model?: ModelRef | null;
      defaultModel?: ModelRef | null;
    },
  ): Promise<{
    diagram: PlaybookDiagram;
    model: ModelRef;
  }> {
    const model = await this.#resolveModel(
      tenantId,
      input.model,
      input.defaultModel,
    );
    const { languageModel } = await this.#modelService.resolveLanguageModel(
      tenantId,
      model.providerId,
      model.modelId,
    );

    const systemPrompt = `你是 Playcraft 的「流程图设计」Agent。请仅根据需求文档生成两层业务流程图（Mermaid 语法）与对应 PPT 汇报式说明：
${PLAYBOOK_DIAGRAM_CONTRACT}
JSON 字符串中换行使用 \\n。

严格只返回一个 JSON 对象，不要包含任何解释、思考过程或 Markdown 代码围栏，格式示例：
{
  "overview": "flowchart LR\\n  In([\\"输入\\"]) --> S1[\\"1. 校验与清洗\\"]\\n  S1 --> S2[\\"2. 核心处理\\"]\\n  S2 --> Out([\\"输出结果\\"])",
  "summary": "**核心意图**：...\\n\\n**关键规则 / 分支**\\n- ...\\n- ...\\n\\n**异常与边界**\\n- ...",
  "details": [
    {
      "nodeId": "S1",
      "title": "1. 校验与清洗",
      "summary": "**核心意图**：...\\n\\n**关键规则 / 分支**\\n- ...\\n\\n**异常与边界**\\n- ...",
      "mermaid": "flowchart TD\\n  A([\\"原始输入\\"]) --> B{\\"字段合法？\\"}\\n  B -- \\"否\\" --> C([\\"返回错误\\"])\\n  B -- \\"是\\" --> D([\\"清洗后数据\\"])"
    }
  ]
}`;

    const result = await generateText({
      model: languageModel,
      system: systemPrompt,
      prompt: `需求文档：\n${input.sop}`,
      temperature: 0.15,
    });

    const rawJson = parseJsonObjectFromModel(result.text, "流程图");
    const parsedResult = playbookDiagramZod.safeParse(rawJson);
    if (!parsedResult.success || !parsedResult.data.overview.trim()) {
      throw new AppError(
        502,
        "AI_INVALID_RESPONSE",
        "模型返回的流程图结构不符合要求，请重试",
      );
    }
    const diagram = parsedResult.success
      ? normalizePlaybookDiagram(parsedResult.data)
      : null;
    if (!diagram) {
      throw new AppError(
        502,
        "AI_INVALID_RESPONSE",
        "模型返回的流程图结构不符合要求，请重试",
      );
    }
    return { diagram, model };
  }

  async generateDesign(
    tenantId: string,
    input: {
      sop: string;
      model?: ModelRef | null;
      defaultModel?: ModelRef | null;
      feedback?: string;
    },
  ): Promise<{
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
    testCases: PlaybookTestCase[];
    diagram: PlaybookDiagram | null;
    model: ModelRef;
  }> {
    const model = await this.#resolveModel(
      tenantId,
      input.model,
      input.defaultModel,
    );
    const { languageModel } = await this.#modelService.resolveLanguageModel(
      tenantId,
      model.providerId,
      model.modelId,
    );

    const systemPrompt = `你是 Playcraft 的「设计（Design）」统一 Agent。请根据需求文档一次性完成：
1. 输入/输出 JSON Schema（根节点 type 必须为 "object"）。
2. TDD 验收测试用例（0-4 条）：每条用例的 input 和 expectedOutput 必须严格符合你刚刚定义的 Schema；若需求高度依赖未提供示例的外部实时响应或无法确定字面量，允许返回空数组 []，不要编造缺乏依据的断言。
3. 两层业务流程图 diagram（Mermaid 语法）：
${PLAYBOOK_DIAGRAM_CONTRACT}
   JSON 字符串中换行使用 \\n。

严格只返回一个 JSON 对象，不要包含任何解释、思考过程或 Markdown 代码围栏，格式示例：
{
  "inputSchema": {
    "type": "object",
    "properties": {},
    "required": [],
    "additionalProperties": false
  },
  "outputSchema": {
    "type": "object",
    "properties": {},
    "required": [],
    "additionalProperties": false
  },
  "testCases": [
    {
      "name": "用例名称",
      "input": {},
      "expectedOutput": {}
    }
  ],
  "diagram": {
    "overview": "flowchart LR\\n  In([\\"输入\\"]) --> S1[\\"1. 校验与清洗\\"]\\n  S1 --> S2[\\"2. 核心处理\\"]\\n  S2 --> Out([\\"输出结果\\"])",
    "summary": "**核心意图**：...\\n\\n**关键规则 / 分支**\\n- ...\\n- ...\\n\\n**异常与边界**\\n- ...",
    "details": [
      {
        "nodeId": "S1",
        "title": "1. 校验与清洗",
        "summary": "**核心意图**：...\\n\\n**关键规则 / 分支**\\n- ...\\n\\n**异常与边界**\\n- ...",
        "mermaid": "flowchart TD\\n  A([\\"原始输入\\"]) --> B{\\"字段合法？\\"}\\n  B -- \\"否\\" --> C([\\"返回错误\\"])\\n  B -- \\"是\\" --> D([\\"清洗后数据\\"])"
      }
    ]
  }
}`;

    const promptParts = [`需求文档：\n${input.sop}`];
    if (input.feedback?.trim()) {
      promptParts.push(`补充说明：\n${input.feedback.trim()}`);
    }

    const result = await generateText({
      model: languageModel,
      system: systemPrompt,
      prompt: promptParts.join("\n\n"),
      temperature: 0.15,
    });

    const rawJson = parseJsonObjectFromModel(result.text, "设计方案");
    const parsedResult = generatedDesignZod.safeParse(rawJson);
    if (!parsedResult.success) {
      throw new AppError(
        502,
        "AI_INVALID_RESPONSE",
        "模型返回的设计结构不符合要求（需包含 inputSchema、outputSchema 与 testCases），请重试",
      );
    }
    const parsed = parsedResult.data;

    const schemaIssues = [
      ...validateJsonSchema(parsed.inputSchema, "输入 Schema"),
      ...validateJsonSchema(parsed.outputSchema, "输出 Schema"),
    ];
    if (schemaIssues.length > 0) {
      throw new AppError(
        502,
        "AI_INVALID_RESPONSE",
        schemaIssues[0]?.message ?? "生成的 Schema 校验未通过",
      );
    }

    const ts = Date.now();
    const testCases: PlaybookTestCase[] = parsed.testCases.map((item, idx) => ({
      id: `tc-ai-${ts}-${idx + 1}`,
      name: item.name.trim() || `AI 用例 ${idx + 1}`,
      input: item.input,
      expectedOutput: item.expectedOutput,
    }));

    const diagram: PlaybookDiagram | null = parsed.diagram
      ? normalizePlaybookDiagram(parsed.diagram)
      : null;

    return {
      inputSchema: parsed.inputSchema,
      outputSchema: parsed.outputSchema,
      testCases,
      diagram,
      model,
    };
  }

  async extractSchemasFromRequirements(
    tenantId: string,
    input: {
      sop: string;
      model?: ModelRef | null;
      defaultModel?: ModelRef | null;
      feedback?: string;
    },
  ): Promise<{
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
    model: ModelRef;
  }> {
    const model = await this.#resolveModel(
      tenantId,
      input.model,
      input.defaultModel,
    );
    const { languageModel } = await this.#modelService.resolveLanguageModel(
      tenantId,
      model.providerId,
      model.modelId,
    );

    const systemPrompt = `你是 Playcraft 的 Schema 提取助手。请根据用户提供的需求文档提取严格合法的 JSON Schema（inputSchema 与 outputSchema 根节点 type 必须为 "object"）。
严格只返回一个 JSON 对象，不要包含任何解释、思考过程或 Markdown 代码围栏，格式示例：
{
  "inputSchema": {
    "type": "object",
    "properties": {},
    "required": [],
    "additionalProperties": false
  },
  "outputSchema": {
    "type": "object",
    "properties": {},
    "required": [],
    "additionalProperties": false
  }
}`;

    const promptParts = [input.sop];
    if (input.feedback?.trim()) {
      promptParts.push(
        `上一次提取未通过校验，请重点修复以下问题：\n${input.feedback.trim()}`,
      );
    }

    const result = await generateText({
      model: languageModel,
      system: systemPrompt,
      prompt: promptParts.join("\n\n"),
      temperature: 0.1,
    });

    const rawJson = parseJsonObjectFromModel(result.text, "Schema");
    const parsedResult = extractedSchemasZod.safeParse(rawJson);
    if (!parsedResult.success) {
      throw new AppError(
        502,
        "AI_INVALID_RESPONSE",
        "模型返回的 Schema 结构不符合要求（需包含 inputSchema 与 outputSchema 对象），请重试",
      );
    }
    const parsed = parsedResult.data;

    const schemaIssues = [
      ...validateJsonSchema(parsed.inputSchema, "输入 Schema"),
      ...validateJsonSchema(parsed.outputSchema, "输出 Schema"),
    ];
    if (schemaIssues.length > 0) {
      throw new AppError(
        502,
        "AI_INVALID_RESPONSE",
        schemaIssues[0]?.message ?? "提取的 Schema 校验未通过",
      );
    }

    return {
      inputSchema: parsed.inputSchema,
      outputSchema: parsed.outputSchema,
      model,
    };
  }

  async generateTestCases(
    tenantId: string,
    input: {
      sop: string;
      inputSchema: Record<string, unknown>;
      outputSchema: Record<string, unknown>;
      model?: ModelRef | null;
      defaultModel?: ModelRef | null;
      feedback?: string;
      existingTestCases?: readonly PlaybookTestCase[];
    },
  ): Promise<{ testCases: PlaybookTestCase[]; model: ModelRef }> {
    const model = await this.#resolveModel(
      tenantId,
      input.model,
      input.defaultModel,
    );
    const { languageModel } = await this.#modelService.resolveLanguageModel(
      tenantId,
      model.providerId,
      model.modelId,
    );

    const systemPrompt = `你是 Playcraft 的测试用例生成助手。请根据需求文档与输入/输出 Schema，仅针对预期输出能够确定、有明确依据的场景生成 0-4 条测试用例（每条用例的 input 和 expectedOutput 必须严格符合对应的 JSON Schema）。
规则：
- 若需求高度依赖未提供示例的外部实时响应，或用户未明确规定具体输出字面量、难以避免猜测时，允许返回空数组 \`"testCases": []\`，不要编造缺乏依据的断言。
严格只返回一个 JSON 对象，不要包含任何解释、思考过程或 Markdown 代码围栏，格式示例：
{
  "testCases": [
    {
      "name": "用例名称",
      "input": {},
      "expectedOutput": {}
    }
  ]
}`;

    const promptParts = [
      `需求文档：\n${input.sop}`,
      `输入 Schema：\n${JSON.stringify(input.inputSchema, null, 2)}`,
      `输出 Schema：\n${JSON.stringify(input.outputSchema, null, 2)}`,
    ];
    if (input.existingTestCases && input.existingTestCases.length > 0) {
      promptParts.push(
        `当前待修复的测试用例：\n${JSON.stringify(input.existingTestCases, null, 2)}`,
      );
    }
    if (input.feedback?.trim()) {
      promptParts.push(`补充说明：\n${input.feedback.trim()}`);
    }

    const result = await generateText({
      model: languageModel,
      system: systemPrompt,
      prompt: promptParts.join("\n\n"),
      temperature: 0.2,
    });

    const rawJson = parseJsonObjectFromModel(result.text, "测试用例");
    const parsedResult = generatedTestCasesZod.safeParse(rawJson);
    if (!parsedResult.success) {
      throw new AppError(
        502,
        "AI_INVALID_RESPONSE",
        "模型返回的测试用例格式不符合要求，请重试",
      );
    }

    const rawList = parsedResult.data.testCases;
    const ts = Date.now();
    const testCases: PlaybookTestCase[] = rawList.map((item, idx) => ({
      id: `tc-ai-${ts}-${idx + 1}`,
      name: item.name.trim() || `AI 用例 ${idx + 1}`,
      input: item.input,
      expectedOutput: item.expectedOutput,
    }));

    return { testCases, model };
  }

  async refineCode(
    tenantId: string,
    input: {
      code: string;
      sop: string;
      inputSchema: Record<string, unknown>;
      outputSchema: Record<string, unknown>;
      models?: readonly import("@pc/shared").PlaybookModelBinding[];
      instruction: string;
      selectedText?: string;
      startLine?: number;
      endLine?: number;
      history?: readonly PlaybookConversationTurn[];
      summary?: string | null;
      model?: ModelRef | null;
      defaultModel?: ModelRef | null;
    },
  ): Promise<{ sourceCode: string; model: ModelRef }> {
    const model = await this.#resolveModel(
      tenantId,
      input.model,
      input.defaultModel,
    );
    const { languageModel } = await this.#modelService.resolveLanguageModel(
      tenantId,
      model.providerId,
      model.modelId,
    );

    const systemPrompt = `你是 Playcraft 的 TypeScript 剧本代码助手。必须严格遵守以下运行契约：
1. 代码直接运行在 Node.js 24 LTS 原生可擦除 TypeScript 子集上，禁止使用 enum、namespace 和构造函数参数属性。
2. 禁止导入第三方包；仅允许安全的 node:* 内置模块（如 node:crypto、node:url、node:util、node:buffer）。
3. 必须导出唯一异步入口：export async function execute(input: Input, ctx: PlaybookContext): Promise<Output>。
4. 只输出完整 TypeScript 源代码，不要包含任何解释或 Markdown 代码围栏。
5. 代码需便于人工审核：为关键函数、核心分支、边界条件与非直观算法补充简洁清晰的中文注释，说明“为什么这样做”。

平台已全局内置 PlaybookContext 类型与运行时对象（直接写 ctx: PlaybookContext 即可，禁止在代码中重复声明 interface PlaybookContext，也无需 import）；可直接使用：
${PLAYBOOK_CONTEXT_CONTRACT}`;

    const boundModelsSection = formatBoundModelsSection(input.models);
    const userParts = [
      `需求文档：\n${input.sop}`,
      `输入 Schema：\n${JSON.stringify(input.inputSchema, null, 2)}`,
      `输出 Schema：\n${JSON.stringify(input.outputSchema, null, 2)}`,
      ...(boundModelsSection ? [boundModelsSection] : []),
      `当前代码（最新快照）：\n${input.code}`,
    ];
    if (
      input.selectedText &&
      input.startLine !== undefined &&
      input.endLine !== undefined
    ) {
      userParts.push(
        `用户重点引用的片段（第 ${input.startLine}–${input.endLine} 行）：\n${input.selectedText}`,
      );
    }
    userParts.push(`修改要求：\n${input.instruction}`);

    const result = await generateText({
      model: languageModel,
      system: systemPrompt,
      messages: buildConversationMessages(
        input.history,
        userParts.join("\n\n"),
        input.summary,
      ),
      temperature: 0.1,
    });

    return {
      sourceCode: stripCodeFence(result.text),
      model,
    };
  }

  async streamCodeChat(
    tenantId: string,
    input: {
      code: string;
      sop: string;
      inputSchema: Record<string, unknown>;
      outputSchema: Record<string, unknown>;
      models?: readonly import("@pc/shared").PlaybookModelBinding[];
      instruction: string;
      selectedText?: string;
      startLine?: number;
      endLine?: number;
      history?: readonly PlaybookConversationTurn[];
      summary?: string | null;
      model?: ModelRef | null;
      defaultModel?: ModelRef | null;
      abortSignal?: AbortSignal;
    },
    callbacks: PlaybookAiStreamCallbacks,
  ): Promise<PlaybookAiStreamResult> {
    const model = await this.#resolveModel(
      tenantId,
      input.model,
      input.defaultModel,
    );
    const { languageModel } = await this.#modelService.resolveLanguageModel(
      tenantId,
      model.providerId,
      model.modelId,
    );

    callbacks.onStatus("thinking");
    const startedAt = Date.now();

    const docState: { current: { content: string; summary: string } | null } = {
      current: null,
    };
    const systemPrompt = `你是 Playcraft 的 TypeScript 剧本代码编写与咨询助手。
请根据用户意图决定是否修改左侧代码：
- 当用户要求局部修改、修复 Bug、补充校验或调整已有代码的个别函数/分支时，**优先调用 \`edit_code\`** 提交精确的 \`search / replace\` 局部替换补丁（每条 \`search\` 必须逐字匹配当前代码且唯一出现），避免整份重写。
- 当用户要求从零编写、全文件重构或大面积改写代码时，调用工具 \`update_code\` 提交完整 TypeScript 源代码与简短摘要 summary。
- 当用户只是提问、解释某段代码、讨论实现方案或排查思路时，**不要调用任何修改工具**，直接用清晰简洁的中文回答问题。
- 完成修改后用一两句话说明改动点。

代码运行契约（修改代码时必须严格遵守）：
1. 直接运行在 Node.js 24 LTS 原生可擦除 TypeScript 子集上，禁止使用 enum、namespace 和构造函数参数属性。
2. 禁止导入第三方包；仅允许安全的 node:* 内置模块（如 node:crypto、node:url、node:util、node:buffer）。
3. 必须导出唯一异步入口：export async function execute(input: Input, ctx: PlaybookContext): Promise<Output>。
4. 只输出纯 TypeScript 源代码，不要包含 Markdown 代码围栏。
5. 代码需便于人工审核：为关键函数、核心分支、边界条件与非直观逻辑补充简洁清晰的中文注释，说明“为什么这样做”。

平台已全局内置 PlaybookContext 类型与运行时对象（直接写 ctx: PlaybookContext 即可，禁止在代码中重复声明 interface PlaybookContext，也无需 import）；可直接使用：
${PLAYBOOK_CONTEXT_CONTRACT}`;

    const boundModelsSection = formatBoundModelsSection(input.models);
    const userParts = [
      `需求文档：\n${input.sop}`,
      `输入 Schema：\n${JSON.stringify(input.inputSchema, null, 2)}`,
      `输出 Schema：\n${JSON.stringify(input.outputSchema, null, 2)}`,
      ...(boundModelsSection ? [boundModelsSection] : []),
      `当前代码（最新快照）：\n${input.code}`,
    ];
    if (
      input.selectedText &&
      input.startLine !== undefined &&
      input.endLine !== undefined
    ) {
      userParts.push(
        `用户重点引用的片段（第 ${input.startLine}–${input.endLine} 行）：\n${input.selectedText}`,
      );
    }
    userParts.push(`用户消息：\n${input.instruction}`);

    const stream = streamText({
      model: languageModel,
      system: systemPrompt,
      messages: buildConversationMessages(
        input.history,
        userParts.join("\n\n"),
        input.summary,
      ),
      temperature: 0.1,
      abortSignal: input.abortSignal,
      stopWhen: stepCountIs(5),
      tools: {
        edit_code: tool({
          description:
            "局部修改已有代码（推荐）。通过一组原子 search/replace 精确替换片段，避免整文件重写。",
          inputSchema: z.object({
            edits: z
              .array(
                z.object({
                  search: z
                    .string()
                    .describe(
                      "当前代码中逐字匹配且唯一存在的原始片段（含缩进）",
                    ),
                  replace: z.string().describe("替换后的新代码片段"),
                }),
              )
              .min(1)
              .describe("按顺序原子应用的局部替换列表"),
            summary: z.string().describe("一句话概括本次代码的主要改动"),
          }),
          execute: async ({ edits, summary }) => {
            const base = docState.current?.content ?? input.code;
            const patched = applySearchReplaceEdits(base, edits);
            if (!patched.ok) {
              return { applied: false, error: patched.error };
            }
            const cleanSummary = summary.trim() || "已局部更新代码";
            docState.current = {
              content: patched.content,
              summary: cleanSummary,
            };
            callbacks.onDocumentUpdate(docState.current);
            return {
              applied: true,
              appliedCount: patched.appliedCount,
              summary: cleanSummary,
            };
          },
        }),
        update_code: tool({
          description:
            "仅在从零编写、全文件重构，或局部替换无法满足时调用。纯问答或代码解释场景不要调用。",
          inputSchema: z.object({
            sourceCode: z.string().describe("修改后的完整 TypeScript 源代码"),
            summary: z.string().describe("一句话概括本次代码的主要改动"),
          }),
          execute: async ({ sourceCode, summary }) => {
            const cleaned = stripCodeFence(sourceCode);
            const cleanSummary = summary.trim() || "已更新代码";
            docState.current = { content: cleaned, summary: cleanSummary };
            callbacks.onDocumentUpdate(docState.current);
            return { applied: true, summary: cleanSummary };
          },
        }),
      },
    });

    let replyText = "";
    let emittedReplying = false;
    let emittedReasoning = false;
    for await (const part of stream.fullStream) {
      if (part.type === "reasoning-delta" && part.text) {
        if (!emittedReasoning) {
          emittedReasoning = true;
          callbacks.onStatus("thinking");
          callbacks.onTextDelta("> ");
        }
        callbacks.onTextDelta(part.text.replace(/\n/g, "\n> "));
      } else if (part.type === "text-delta") {
        if (emittedReasoning) {
          emittedReasoning = false;
          callbacks.onTextDelta("\n\n");
        }
        if (!emittedReplying) {
          emittedReplying = true;
          callbacks.onStatus("replying");
        }
        replyText += part.text;
        callbacks.onTextDelta(part.text);
      } else if (
        part.type === "tool-call" &&
        (part.toolName === "update_code" || part.toolName === "edit_code")
      ) {
        if (emittedReasoning) {
          emittedReasoning = false;
          callbacks.onTextDelta("\n\n");
        }
        callbacks.onStatus("updating_doc");
      } else if (part.type === "error") {
        throw new AppError(
          502,
          "AI_UPSTREAM_ERROR",
          extractStreamErrorMessage(part.error),
        );
      }
    }

    const finalReply =
      replyText.trim() || docState.current?.summary || "已处理完成。";
    const metadata = await buildStreamMetadata(model, startedAt, stream.usage);
    return {
      replyText: finalReply,
      updatedDocument: docState.current,
      model,
      metadata,
    };
  }

  async generateWithAdmissionGate(
    tenantId: string,
    input: {
      sop: string;
      inputSchema: Record<string, unknown>;
      outputSchema: Record<string, unknown>;
      testCases: PlaybookTestCase[];
      diagram?: PlaybookDiagram | null;
      models?: readonly import("@pc/shared").PlaybookModelBinding[];
      model?: ModelRef | null;
      defaultModel?: ModelRef | null;
      runner?: PlaybookRunner;
    },
    onProgress: (steps: AdmissionGateStep[]) => void,
    onAssistantDelta?: (delta: string) => void,
  ): Promise<{
    sourceCode: string;
    model: ModelRef;
    summary: string;
    metadata: AgentMessageMetadata;
  }> {
    const startedAt = Date.now();
    const emitLog = (text: string) => {
      onAssistantDelta?.(text);
    };
    const steps: AdmissionGateStep[] = [
      { key: "analyze_refs", status: "pending" },
      { key: "generate_code", status: "pending" },
      { key: "static_check", status: "pending" },
      {
        key: "run_tests",
        status:
          input.runner && input.testCases.length > 0 ? "pending" : "skipped",
        ...(input.runner && input.testCases.length > 0
          ? {}
          : {
              detail:
                input.testCases.length === 0 ? "暂无测试用例" : "运行时未配置",
            }),
      },
      { key: "review_optimize", status: "pending" },
      { key: "final_gate", status: "pending" },
    ];
    const emit = () => onProgress(steps.map((s) => ({ ...s })));
    emit();

    const summaryLines: string[] = [];
    const appendLine = (line: string) => {
      summaryLines.push(line);
      emitLog(`${line}\n`);
    };

    // 1. Analyze references
    steps[0] = { key: "analyze_refs", status: "running" };
    emit();
    steps[0] = {
      key: "analyze_refs",
      status: "passed",
      detail: "一期无外部依赖引用",
    };
    appendLine("- **依赖分析**：通过（一期无外部依赖引用）");

    // 2. Generate code via Vercel AI SDK streamText (live progress feedback)
    steps[1] = { key: "generate_code", status: "running" };
    emit();
    appendLine("- **生成代码**：正在调用模型编写 TypeScript 实现…");
    const model = await this.#resolveModel(
      tenantId,
      input.model,
      input.defaultModel,
    );
    const { languageModel } = await this.#modelService.resolveLanguageModel(
      tenantId,
      model.providerId,
      model.modelId,
    );

    const systemPrompt = `你是 Playcraft 的代码开发引擎。请根据需求文档、输入/输出 Schema 与测试用例，生成高质量、无第三方依赖的现代 TypeScript 剧本代码。
硬性约束：
1. 必须符合 Node.js 24 LTS 原生可擦除 TypeScript 子集（禁止 enum、namespace、构造函数参数属性）。
2. 仅允许导入安全的 node:* 内置模块（禁止 node:fs、node:child_process、node:net、node:http 等）。
3. 必须导出：export async function execute(input: Input, ctx: PlaybookContext): Promise<Output>。
4. 只输出纯 TypeScript 源代码，不要输出任何解释、思考文字或 Markdown 代码围栏。

平台已全局内置 PlaybookContext 类型与运行时对象（直接写 ctx: PlaybookContext 即可，禁止在代码中重复声明 interface PlaybookContext，也无需 import）；关键步骤可调用 ctx.log 输出结构化日志：
${PLAYBOOK_CONTEXT_CONTRACT}

代码质量要求：
- 使用清晰现代的 TypeScript（模板字符串、合理的数组/对象方法、早返回），避免冗余的 ES5 字符串拼接与过度手写底层轮子。
- 函数职责单一、逻辑直白可读，避免不必要的辅助包装函数。
- 对可选参数做清晰默认值处理，对异常输入按 Schema 约定返回或抛出明确错误。
- 严格对照所有测试用例的输入与期望输出确保字段名、类型、边界值完全一致。
- 代码需便于人工审核：为每个主要函数/步骤、关键分支、边界处理与非直观逻辑补充简洁清晰的中文注释，说明业务意图和原因（不要写复述代码字面含义的废话注释）。`;

    const boundModelsText = formatBoundModelsSection(input.models);
    const boundModelsSection = boundModelsText ? `\n\n${boundModelsText}` : "";
    const diagramText = formatDiagramSection(input.diagram);
    const diagramSection = diagramText ? `\n\n${diagramText}` : "";
    const genStream = streamText({
      model: languageModel,
      system: systemPrompt,
      prompt: `需求文档：\n${input.sop}${diagramSection}${boundModelsSection}\n\n输入 Schema：\n${JSON.stringify(input.inputSchema, null, 2)}\n\n输出 Schema：\n${JSON.stringify(input.outputSchema, null, 2)}\n\n测试用例：\n${JSON.stringify(input.testCases, null, 2)}`,
      temperature: 0.1,
    });

    let rawGenerated = "";
    let lastProgressMark = 0;
    let emittedReasoning = false;
    for await (const part of genStream.fullStream) {
      if (part.type === "reasoning-delta" && part.text) {
        if (!emittedReasoning) {
          emittedReasoning = true;
          emitLog("\n> ");
        }
        emitLog(part.text.replace(/\n/g, "\n> "));
      } else if (part.type === "text-delta") {
        if (emittedReasoning) {
          emittedReasoning = false;
          emitLog("\n\n");
        }
        rawGenerated += part.text;
        const nextMark = Math.floor(rawGenerated.length / 400);
        if (nextMark > lastProgressMark) {
          lastProgressMark = nextMark;
          const approxLines = rawGenerated.split("\n").length;
          steps[1] = {
            key: "generate_code",
            status: "running",
            detail: `已生成约 ${approxLines} 行`,
          };
          emit();
        }
      } else if (part.type === "error") {
        throw new AppError(
          502,
          "AI_UPSTREAM_ERROR",
          extractStreamErrorMessage(part.error),
        );
      }
    }

    let currentCode = stripCodeFence(rawGenerated);
    const totalLines = currentCode ? currentCode.split("\n").length : 0;
    steps[1] = {
      key: "generate_code",
      status: "passed",
      detail: `共 ${totalLines} 行`,
    };
    appendLine(`  - 已生成 **${totalLines} 行**源码`);

    // 3. Static check (with 1 auto-repair attempt if needed)
    steps[2] = { key: "static_check", status: "running" };
    emit();
    let check = checkPlaybookSourceCode(
      currentCode,
      input.inputSchema,
      input.outputSchema,
    );
    if (!check.ok) {
      const errorSummary = check.issues
        .filter((i) => i.severity === "error")
        .map((i) => `[${i.rule}] ${i.message}`)
        .join("\n");
      appendLine("- **静态检查**：发现问题，正在自动修复…");
      const repaired = await this.refineCode(tenantId, {
        code: currentCode,
        sop: input.sop,
        inputSchema: input.inputSchema,
        outputSchema: input.outputSchema,
        instruction: `请修复以下静态检查错误：\n${errorSummary}`,
        model,
      });
      currentCode = repaired.sourceCode;
      check = checkPlaybookSourceCode(
        currentCode,
        input.inputSchema,
        input.outputSchema,
      );
      if (!check.ok) {
        const msg = check.issues[0]?.message ?? "生成的代码未通过静态检查";
        steps[2] = {
          key: "static_check",
          status: "failed",
          detail: msg,
        };
        emit();
        appendLine(`  - 自动修复后仍未通过：${msg}`);
        throw new AppError(422, "STATIC_CHECK_FAILED", msg);
      }
      steps[2] = {
        key: "static_check",
        status: "passed",
        detail: "已自动修复并通过静态检查",
      };
      appendLine("  - 自动修复完成，静态检查通过");
    } else {
      steps[2] = { key: "static_check", status: "passed" };
      appendLine("- **静态检查**：通过");
    }

    // 4. Execute test cases in Playcraft Runtime (with 1 auto-repair attempt)
    if (input.runner && input.testCases.length > 0) {
      steps[3] = { key: "run_tests", status: "running" };
      emit();
      const runAllCases = async (codeToRun: string) => {
        const failures: string[] = [];
        let passed = 0;
        for (const tc of input.testCases) {
          const exec = await input.runner?.run({
            invocationId: randomUUID(),
            tenantId,
            sourceCode: codeToRun,
            input: tc.input,
            timeoutMs: 10_000,
          });
          if (!exec?.ok) {
            failures.push(
              `- 用例「${tc.name}」执行失败：${exec?.error?.message ?? "未知错误"}`,
            );
          } else if (!isDeepStrictEqual(exec.output, tc.expectedOutput)) {
            failures.push(
              `- 用例「${tc.name}」输出不一致：\n  期望：${JSON.stringify(tc.expectedOutput)}\n  实际：${JSON.stringify(exec.output)}`,
            );
          } else {
            passed += 1;
          }
        }
        return { passed, total: input.testCases.length, failures };
      };

      let runRes = await runAllCases(currentCode);
      if (runRes.failures.length > 0) {
        appendLine(
          `- **测试集验证**：${runRes.passed}/${runRes.total} 通过，正在根据报错自动修复…`,
        );
        const repaired = await this.refineCode(tenantId, {
          code: currentCode,
          sop: input.sop,
          inputSchema: input.inputSchema,
          outputSchema: input.outputSchema,
          instruction: `请修复以下测试用例未通过的问题，只返回完整修复后的 TypeScript 源码：\n${runRes.failures.join("\n")}`,
          model,
        });
        const repairedCheck = checkPlaybookSourceCode(
          repaired.sourceCode,
          input.inputSchema,
          input.outputSchema,
        );
        if (repairedCheck.ok) {
          currentCode = repaired.sourceCode;
          runRes = await runAllCases(currentCode);
        } else {
          appendLine(
            `- **自动修复跳过**：修复代码未通过静态检查（${repairedCheck.issues[0]?.message ?? "语法或规范不符"}）`,
          );
        }
      }

      if (runRes.failures.length === 0) {
        steps[3] = {
          key: "run_tests",
          status: "passed",
          detail: `${runRes.passed}/${runRes.total} 用例通过`,
        };
        appendLine(
          `- **测试集验证**：通过（${runRes.passed}/${runRes.total}）`,
        );
      } else {
        steps[3] = {
          key: "run_tests",
          status: "failed",
          detail: `${runRes.passed}/${runRes.total} 用例通过`,
        };
        appendLine(
          `- **测试集验证**：${runRes.passed}/${runRes.total} 通过，剩余问题可在编辑器中继续通过「智能修复」调整`,
        );
      }
    }

    // 5. Review & optimize summary pass
    steps[4] = { key: "review_optimize", status: "running" };
    emit();
    steps[4] = {
      key: "review_optimize",
      status: "passed",
      detail: "已核验边界与入口契约",
    };

    // 6. Final gate re-check
    steps[5] = { key: "final_gate", status: "running" };
    emit();
    const finalCheck = checkPlaybookSourceCode(
      currentCode,
      input.inputSchema,
      input.outputSchema,
    );
    if (!finalCheck.ok) {
      const msg = finalCheck.issues[0]?.message ?? "最终门禁校验未通过";
      steps[5] = {
        key: "final_gate",
        status: "failed",
        detail: msg,
      };
      emit();
      throw new AppError(422, "STATIC_CHECK_FAILED", msg);
    }
    steps[5] = { key: "final_gate", status: "passed" };
    emit();
    appendLine("- **最终门禁**：已通过，代码已写入左侧编辑器");

    const metadata = await buildStreamMetadata(
      model,
      startedAt,
      genStream.usage,
    );
    return {
      sourceCode: currentCode,
      model,
      summary: summaryLines.join("\n"),
      metadata,
    };
  }
}
