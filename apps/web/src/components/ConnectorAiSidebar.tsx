import {
  ArrowUpOutlined,
  CheckOutlined,
  ClearOutlined,
  CloseOutlined,
  MenuUnfoldOutlined,
  UserOutlined,
} from "@ant-design/icons";
import type { ModelRef } from "@pc/shared";
import {
  Button,
  Card,
  Input,
  Space,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import { useRef, useState } from "react";
import { useI18n } from "../preferences/I18nContext.tsx";
import {
  type ConnectorParamDef,
  type HttpConnectorConfig,
  parseCurl,
  syncParamsWithConfig,
} from "../utils/curl.ts";
import { AiSparkleIcon } from "./AiSparkleIcon.tsx";
import { ModelSelector } from "./ModelSelector.tsx";

const { Text } = Typography;

export interface ConnectorProposal {
  id: string;
  summary: string;
  changes: string[];
  config: HttpConnectorConfig;
  params: ConnectorParamDef[];
  status: "pending" | "applied" | "dismissed";
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  proposal?: ConnectorProposal;
}

export interface ConnectorAiSidebarProps {
  currentConfig: HttpConnectorConfig;
  currentParams: ConnectorParamDef[];
  width?: number;
  onApplyProposal: (
    config: HttpConnectorConfig,
    params: ConnectorParamDef[],
  ) => void;
  onClose: () => void;
}

const DEFAULT_HEADERS = [
  { key: "Accept", value: "application/json", enabled: true },
  { key: "Content-Type", value: "application/json", enabled: true },
];

function guessParamDescription(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes("token") || lower.includes("key")) return "访问凭据";
  if (lower.includes("owner") || lower.includes("org")) return "组织或用户名";
  if (lower.includes("repo")) return "仓库名称";
  if (lower.includes("channel")) return "目标频道";
  if (lower.includes("title")) return "标题";
  if (lower.includes("text") || lower.includes("msg") || lower.includes("body"))
    return "正文内容";
  if (lower.includes("hook")) return "Webhook 标识";
  if (lower.includes("id")) return "资源 ID";
  return `${name} 参数`;
}

function buildMockReply(
  prompt: string,
  currentConfig: HttpConnectorConfig,
  currentParams: ConnectorParamDef[],
): { content: string; proposal?: ConnectorProposal } {
  const trimmed = prompt.trim();
  const lower = trimmed.toLowerCase();

  // 1. Real cURL parsing when user pastes a cURL command
  if (
    /(^|\s)curl\s+/i.test(trimmed) ||
    trimmed.includes(" -H ") ||
    trimmed.includes(" -X ")
  ) {
    try {
      const parsed = parseCurl(trimmed);
      const nextParams = syncParamsWithConfig(parsed, currentParams).map(
        (p) => ({
          ...p,
          description: p.description || guessParamDescription(p.name),
        }),
      );
      return {
        content:
          "已解析你粘贴的 cURL，并同步提取了占位符参数。确认无误后可一键应用。",
        proposal: {
          id: `prop-${Date.now()}`,
          summary: `${parsed.method} ${parsed.url}`,
          changes: [
            `方法与地址更新为 ${parsed.method}`,
            `识别 ${parsed.headers.length} 个请求头、${parsed.query.length} 个查询参数`,
            `同步 ${nextParams.length} 个占位符参数`,
          ],
          config: parsed,
          params: nextParams,
          status: "pending",
        },
      };
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      if (code === "FILE_ARG_NOT_ALLOWED") {
        return {
          content:
            "检测到本地文件参数（如 `@file`），出于安全限制无法解析，请改为内联内容或占位符后重试。",
        };
      }
      return {
        content:
          "这段 cURL 暂未能完整解析，请检查引号是否闭合以及 URL 是否以 `http://` 或 `https://` 开头。",
      };
    }
  }

  // 2. Add common headers / JSON content type
  if (
    lower.includes("header") ||
    lower.includes("请求头") ||
    lower.includes("bearer") ||
    lower.includes("鉴权")
  ) {
    const nextConfig = structuredClone(currentConfig);
    const changes: string[] = [];
    for (const def of DEFAULT_HEADERS) {
      if (
        !nextConfig.headers.some(
          (h) => h.key.toLowerCase() === def.key.toLowerCase(),
        )
      ) {
        nextConfig.headers.push({ ...def });
        changes.push(`新增请求头 ${def.key}: ${def.value}`);
      }
    }
    if (
      (lower.includes("bearer") || lower.includes("鉴权")) &&
      !nextConfig.headers.some((h) => h.key.toLowerCase() === "authorization")
    ) {
      nextConfig.headers.unshift({
        key: "Authorization",
        value: "Bearer {{token}}",
        enabled: true,
      });
      changes.push("新增 Authorization: Bearer {{token}}");
    }
    if (changes.length === 0) {
      return {
        content:
          "当前配置已包含常用的 Accept、Content-Type 与鉴权请求头，无需重复添加。",
      };
    }
    const nextParams = syncParamsWithConfig(nextConfig, currentParams).map(
      (p) => ({
        ...p,
        description: p.description || guessParamDescription(p.name),
      }),
    );
    return {
      content: "已为你补全常用请求头与对应占位符，请确认是否应用。",
      proposal: {
        id: `prop-${Date.now()}`,
        summary: `补全 ${changes.length} 个请求头`,
        changes,
        config: nextConfig,
        params: nextParams,
        status: "pending",
      },
    };
  }

  // 3. Extract and fill parameter descriptions
  if (
    lower.includes("参数") ||
    lower.includes("说明") ||
    lower.includes("占位符")
  ) {
    const nextParams = syncParamsWithConfig(currentConfig, currentParams).map(
      (p) => ({
        ...p,
        description: p.description || guessParamDescription(p.name),
      }),
    );
    return {
      content: "已扫描请求配置中的占位符并补全缺失的参数说明。",
      proposal: {
        id: `prop-${Date.now()}`,
        summary: `更新 ${nextParams.length} 个参数定义`,
        changes: nextParams.map(
          (p) => `${p.name}：${p.description || "无说明"}`,
        ),
        config: structuredClone(currentConfig),
        params: nextParams,
        status: "pending",
      },
    };
  }

  // 4. Generic template suggestion (GitHub / Slack / Feishu / fallback)
  if (lower.includes("feishu") || lower.includes("飞书")) {
    const cfg: HttpConnectorConfig = {
      method: "POST",
      url: "https://open.feishu.cn/open-apis/bot/v2/hook/{{hook_id}}",
      headers: [
        { key: "Content-Type", value: "application/json", enabled: true },
      ],
      query: [],
      bodyType: "json",
      body: '{\n  "msg_type": "text",\n  "content": { "text": "{{text}}" }\n}',
      timeoutMs: 10_000,
    };
    const nextParams = syncParamsWithConfig(cfg, []).map((p) => ({
      ...p,
      description: guessParamDescription(p.name),
    }));
    return {
      content: "已起草飞书群机器人 Webhook 配置草案，应用后可继续微调。",
      proposal: {
        id: `prop-${Date.now()}`,
        summary: "飞书群机器人 Webhook",
        changes: [
          "POST https://open.feishu.cn/open-apis/bot/v2/hook/{{hook_id}}",
          "提取参数：hook_id、text",
        ],
        config: cfg,
        params: nextParams,
        status: "pending",
      },
    };
  }

  if (lower.includes("slack")) {
    const cfg: HttpConnectorConfig = {
      method: "POST",
      url: "https://slack.com/api/chat.postMessage",
      headers: [
        { key: "Authorization", value: "Bearer {{bot_token}}", enabled: true },
        { key: "Content-Type", value: "application/json", enabled: true },
      ],
      query: [],
      bodyType: "json",
      body: '{\n  "channel": "{{channel}}",\n  "text": "{{text}}"\n}',
      timeoutMs: 10_000,
    };
    const nextParams = syncParamsWithConfig(cfg, []).map((p) => ({
      ...p,
      description: guessParamDescription(p.name),
    }));
    return {
      content: "已起草 Slack 发消息接口配置草案，应用后可测试连通性。",
      proposal: {
        id: `prop-${Date.now()}`,
        summary: "Slack 消息接口",
        changes: [
          "POST https://slack.com/api/chat.postMessage",
          "提取参数：bot_token、channel、text",
        ],
        config: cfg,
        params: nextParams,
        status: "pending",
      },
    };
  }

  return {
    content:
      "当前为前端原型演示。你可以直接粘贴一段 cURL 命令，或让我「补全请求头」、「提取参数说明」、「生成飞书/Slack Webhook 配置」，我会给出可确认的变更预览。",
  };
}

export function ConnectorAiSidebar({
  currentConfig,
  currentParams,
  width = 360,
  onApplyProposal,
  onClose,
}: ConnectorAiSidebarProps) {
  const { t } = useI18n();
  const { token } = theme.useToken();
  const [model, setModel] = useState<ModelRef | undefined>(undefined);
  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    setTimeout(() => {
      scrollRef.current?.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: "smooth",
      });
    }, 0);
  };

  const sendPrompt = (text: string) => {
    const prompt = text.trim();
    if (!prompt || thinking) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: prompt,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setThinking(true);
    scrollToBottom();

    setTimeout(() => {
      const reply = buildMockReply(prompt, currentConfig, currentParams);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: reply.content,
          proposal: reply.proposal,
        },
      ]);
      setThinking(false);
      scrollToBottom();
    }, 320);
  };

  const updateProposalStatus = (
    messageId: string,
    status: "applied" | "dismissed",
  ) => {
    setMessages((prev) =>
      prev.map((msg) =>
        msg.id === messageId && msg.proposal
          ? { ...msg, proposal: { ...msg.proposal, status } }
          : msg,
      ),
    );
  };

  const quickPrompts = [
    t("connectors.ai.quickHeaders"),
    t("connectors.ai.quickParams"),
    t("connectors.ai.quickFeishu"),
  ];

  return (
    <Card
      style={{
        width,
        flexShrink: 0,
        borderRadius: token.borderRadiusLG,
        display: "flex",
        flexDirection: "column",
        height: "100%",
        overflow: "hidden",
      }}
      styles={{
        header: { minHeight: 48, padding: "0 14px", flexShrink: 0 },
        body: {
          flex: 1,
          display: "flex",
          flexDirection: "column",
          padding: 0,
          minHeight: 0,
        },
      }}
      title={
        <Space size={6}>
          <AiSparkleIcon size={14} tone="gradient" />
          <span style={{ fontSize: 13 }}>{t("connectors.ai.title")}</span>
        </Space>
      }
      extra={
        <Space size={2}>
          <Tooltip title={t("connectors.ai.clear")}>
            <Button
              type="text"
              size="small"
              icon={<ClearOutlined />}
              disabled={messages.length === 0}
              onClick={() => setMessages([])}
            />
          </Tooltip>
          <Tooltip title={t("connectors.ai.collapse")}>
            <Button
              type="text"
              size="small"
              icon={<MenuUnfoldOutlined />}
              onClick={onClose}
            />
          </Tooltip>
        </Space>
      }
    >
      {/* Messages */}
      <div
        ref={scrollRef}
        style={{
          flex: 1,
          overflowY: "auto",
          padding: 14,
          display: "flex",
          flexDirection: "column",
          gap: 14,
          minHeight: 0,
        }}
      >
        {messages.length === 0 ? (
          <Space direction="vertical" size={14} style={{ width: "100%" }}>
            <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
              <div
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: token.borderRadius,
                  background: token.colorFillAlter,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <AiSparkleIcon size={14} tone="gradient" />
              </div>
              <Text style={{ fontSize: 13, lineHeight: 1.6 }}>
                {t("connectors.ai.welcome")}
              </Text>
            </div>
            <Space direction="vertical" size={6} style={{ width: "100%" }}>
              {quickPrompts.map((label) => (
                <Button
                  key={label}
                  block
                  size="small"
                  style={{ textAlign: "left", justifyContent: "flex-start" }}
                  onClick={() => sendPrompt(label)}
                >
                  {label}
                </Button>
              ))}
            </Space>
          </Space>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              style={{
                display: "flex",
                gap: 10,
                alignItems: "flex-start",
                flexDirection: msg.role === "user" ? "row-reverse" : "row",
              }}
            >
              <div
                style={{
                  width: 28,
                  height: 28,
                  borderRadius:
                    msg.role === "assistant" ? token.borderRadius : "50%",
                  background:
                    msg.role === "assistant"
                      ? token.colorFillAlter
                      : token.colorPrimaryBg,
                  color: msg.role === "user" ? token.colorPrimary : undefined,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                {msg.role === "assistant" ? (
                  <AiSparkleIcon size={14} tone="gradient" />
                ) : (
                  <UserOutlined style={{ fontSize: 13 }} />
                )}
              </div>

              <div
                style={{
                  maxWidth: "84%",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div
                  style={{
                    padding: "8px 12px",
                    borderRadius: token.borderRadiusLG,
                    background:
                      msg.role === "user"
                        ? token.colorFillAlter
                        : "transparent",
                    fontSize: 13,
                    lineHeight: 1.6,
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                >
                  {msg.content}
                </div>

                {msg.proposal && (
                  <div
                    style={{
                      padding: 12,
                      borderRadius: token.borderRadius,
                      border: `1px solid ${token.colorBorderSecondary}`,
                      background: token.colorFillAlter,
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <Text strong ellipsis style={{ fontSize: 12.5 }}>
                        {msg.proposal.summary}
                      </Text>
                      {msg.proposal.status === "applied" && (
                        <Tag color="success" style={{ marginInlineEnd: 0 }}>
                          {t("connectors.ai.applied")}
                        </Tag>
                      )}
                      {msg.proposal.status === "dismissed" && (
                        <Tag style={{ marginInlineEnd: 0 }}>
                          {t("connectors.ai.dismissed")}
                        </Tag>
                      )}
                    </div>

                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 2,
                      }}
                    >
                      {msg.proposal.changes.map((line) => (
                        <Text
                          key={line}
                          type="secondary"
                          style={{ fontSize: 12 }}
                        >
                          · {line}
                        </Text>
                      ))}
                    </div>

                    {msg.proposal.status === "pending" && (
                      <Space size={8} style={{ paddingTop: 2 }}>
                        <Button
                          type="primary"
                          size="small"
                          icon={<CheckOutlined />}
                          onClick={() => {
                            if (!msg.proposal) return;
                            onApplyProposal(
                              msg.proposal.config,
                              msg.proposal.params,
                            );
                            updateProposalStatus(msg.id, "applied");
                          }}
                        >
                          {t("connectors.ai.apply")}
                        </Button>
                        <Button
                          size="small"
                          icon={<CloseOutlined />}
                          onClick={() =>
                            updateProposalStatus(msg.id, "dismissed")
                          }
                        >
                          {t("connectors.ai.dismiss")}
                        </Button>
                      </Space>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))
        )}

        {thinking && (
          <Text type="secondary" style={{ fontSize: 12, paddingLeft: 38 }}>
            {t("connectors.ai.thinking")}
          </Text>
        )}
      </div>

      {/* Composer */}
      <div
        style={{
          padding: 12,
          borderTop: `1px solid ${token.colorBorderSecondary}`,
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <Input.TextArea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              sendPrompt(input);
            }
          }}
          autoSize={{ minRows: 2, maxRows: 6 }}
          placeholder={t("connectors.ai.placeholder")}
        />
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <ModelSelector
            modelType="chat"
            size="small"
            variant="borderless"
            value={model}
            onChange={setModel}
            popupMatchSelectWidth={false}
            style={{ minWidth: 120, maxWidth: 200 }}
          />
          <Button
            type="primary"
            size="small"
            shape="circle"
            icon={<ArrowUpOutlined />}
            disabled={!input.trim() || thinking}
            onClick={() => sendPrompt(input)}
          />
        </div>
      </div>
    </Card>
  );
}
