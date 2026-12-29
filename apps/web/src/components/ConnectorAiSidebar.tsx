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
import type { MessageKey } from "../preferences/messages.ts";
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

type TranslateFn = (
  key: MessageKey,
  params?: Record<string, string | number>,
) => string;

function guessParamDescription(name: string, t: TranslateFn): string {
  const lower = name.toLowerCase();
  if (lower.includes("token") || lower.includes("key")) {
    return t("connectors.ai.paramToken");
  }
  if (lower.includes("owner") || lower.includes("org")) {
    return t("connectors.ai.paramOwner");
  }
  if (lower.includes("repo")) return t("connectors.ai.paramRepo");
  if (lower.includes("channel")) return t("connectors.ai.paramChannel");
  if (lower.includes("title")) return t("connectors.ai.paramTitle");
  if (
    lower.includes("text") ||
    lower.includes("msg") ||
    lower.includes("body")
  ) {
    return t("connectors.ai.paramBody");
  }
  if (lower.includes("hook")) return t("connectors.ai.paramHook");
  if (lower.includes("id")) return t("connectors.ai.paramId");
  return t("connectors.ai.paramDefault", { name });
}

function buildMockReply(
  prompt: string,
  currentConfig: HttpConnectorConfig,
  currentParams: ConnectorParamDef[],
  t: TranslateFn,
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
          description: p.description || guessParamDescription(p.name, t),
        }),
      );
      return {
        content: t("connectors.ai.curlParsed"),
        proposal: {
          id: `prop-${Date.now()}`,
          summary: `${parsed.method} ${parsed.url}`,
          changes: [
            t("connectors.ai.curlMethodChange", { method: parsed.method }),
            t("connectors.ai.curlHeadersQuery", {
              headers: parsed.headers.length,
              query: parsed.query.length,
            }),
            t("connectors.ai.curlParamsSync", { count: nextParams.length }),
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
          content: t("connectors.ai.curlFileBlocked"),
        };
      }
      return {
        content: t("connectors.ai.curlParseFailed"),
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
        changes.push(
          t("connectors.ai.headerAdded", { key: def.key, value: def.value }),
        );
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
      changes.push(t("connectors.ai.headerAuthAdded"));
    }
    if (changes.length === 0) {
      return {
        content: t("connectors.ai.headersAlreadyExist"),
      };
    }
    const nextParams = syncParamsWithConfig(nextConfig, currentParams).map(
      (p) => ({
        ...p,
        description: p.description || guessParamDescription(p.name, t),
      }),
    );
    return {
      content: t("connectors.ai.headersReply"),
      proposal: {
        id: `prop-${Date.now()}`,
        summary: t("connectors.ai.headersSummary", { count: changes.length }),
        changes,
        config: nextConfig,
        params: nextParams,
        status: "pending",
      },
    };
  }

  // 3. Extract and fill parameter descriptions
  if (
    lower.includes("param") ||
    lower.includes("description") ||
    lower.includes("参数") ||
    lower.includes("说明") ||
    lower.includes("占位符")
  ) {
    const nextParams = syncParamsWithConfig(currentConfig, currentParams).map(
      (p) => ({
        ...p,
        description: p.description || guessParamDescription(p.name, t),
      }),
    );
    return {
      content: t("connectors.ai.paramsReply"),
      proposal: {
        id: `prop-${Date.now()}`,
        summary: t("connectors.ai.paramsSummary", { count: nextParams.length }),
        changes: nextParams.map(
          (p) =>
            `${p.name}: ${p.description || t("connectors.ai.paramsNoDesc")}`,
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
      description: guessParamDescription(p.name, t),
    }));
    return {
      content: t("connectors.ai.feishuReply"),
      proposal: {
        id: `prop-${Date.now()}`,
        summary: t("connectors.ai.feishuSummary"),
        changes: [
          "POST https://open.feishu.cn/open-apis/bot/v2/hook/{{hook_id}}",
          t("connectors.ai.feishuParams"),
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
      description: guessParamDescription(p.name, t),
    }));
    return {
      content: t("connectors.ai.slackReply"),
      proposal: {
        id: `prop-${Date.now()}`,
        summary: t("connectors.ai.slackSummary"),
        changes: [
          "POST https://slack.com/api/chat.postMessage",
          t("connectors.ai.slackParams"),
        ],
        config: cfg,
        params: nextParams,
        status: "pending",
      },
    };
  }

  return {
    content: t("connectors.ai.fallbackReply"),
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

  const newlineShortcut =
    typeof navigator !== "undefined" &&
    /mac/i.test(navigator.platform || navigator.userAgent)
      ? "⌘ + Enter"
      : "Ctrl + Enter";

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
      const reply = buildMockReply(prompt, currentConfig, currentParams, t);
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
                  borderRadius: 8,
                  background:
                    msg.role === "assistant"
                      ? token.colorFillAlter
                      : token.colorPrimary,
                  color:
                    msg.role === "user" ? token.colorTextLightSolid : undefined,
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
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              if (e.ctrlKey || e.metaKey || e.shiftKey) {
                return;
              }
              e.preventDefault();
              sendPrompt(input);
            }
          }}
          autoSize={{ minRows: 2, maxRows: 6 }}
          placeholder={t("connectors.ai.placeholder", { newlineShortcut })}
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
