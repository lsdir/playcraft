import {
  ArrowUpOutlined,
  CheckOutlined,
  ClearOutlined,
  CopyOutlined,
  DownOutlined,
  MenuUnfoldOutlined,
  SearchOutlined,
  UserOutlined,
} from "@ant-design/icons";
import type { ModelRef, PlaybookAiMessageMetadata } from "@pc/shared";
import { useQuery } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Card,
  Input,
  Popover,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { fetchModelOptions } from "../api/admin.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import { useThemeMode } from "../preferences/ThemeContext.tsx";
import { getAiAccentTokens } from "../utils/aiTheme.ts";
import { AiSparkleIcon } from "./AiSparkleIcon.tsx";
import { SopInlineComposer } from "./SopInlineComposer.tsx";
import { SopMarkdownPreview } from "./SopMarkdownPreview.tsx";

const { Text } = Typography;

export interface SopAiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  metadata?: PlaybookAiMessageMetadata | null;
}

function formatDurationMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatTokenCount(count: number): string {
  if (count >= 1000) return `${(count / 1000).toFixed(1)}k`;
  return String(count);
}

export interface SopAiReference {
  id: string;
  decorationId: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  text: string;
  stale: boolean;
}

export function formatSopRefRange(ref: {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}): string {
  return `L${ref.startLine}:${ref.startColumn}-${ref.endLine}:${ref.endColumn}`;
}

export interface SopAiSidebarProps {
  messages: SopAiMessage[];
  loading: boolean;
  canWrite: boolean;
  isRefining: boolean;
  hasPendingDiff: boolean;
  pendingHunkCount: number;
  references: SopAiReference[];
  pendingInsert: { ref: SopAiReference; seq: number } | null;
  width?: number;
  model?: ModelRef;
  welcomeText?: string;
  quickActions?: string[];
  streamingStatus?:
    | "compacting"
    | "thinking"
    | "replying"
    | "updating_doc"
    | null;
  onStop?: () => void;
  onModelChange: (next: ModelRef | undefined, source?: "user" | "auto") => void;
  onFocusReference: (ref: SopAiReference) => void;
  onRemoveReference: (id: string) => void;
  onSend: (prompt: string, usedRefIds: string[]) => void;
  onClearChat: () => void;
  onClose: () => void;
}

export function SopAiSidebar({
  messages,
  loading,
  canWrite,
  isRefining,
  hasPendingDiff,
  pendingHunkCount,
  references,
  pendingInsert,
  width = 348,
  model,
  welcomeText,
  quickActions: customQuickActions,
  streamingStatus,
  onStop,
  onModelChange,
  onFocusReference,
  onRemoveReference,
  onSend,
  onClearChat,
  onClose,
}: SopAiSidebarProps) {
  const { t } = useI18n();
  const { modal } = AntdApp.useApp();
  const { user } = useAuth();
  const { mode } = useThemeMode();
  const { token } = theme.useToken();
  const ai = getAiAccentTokens(mode);
  const [hasInput, setHasInput] = useState(false);
  const [clearSeq, setClearSeq] = useState(0);
  const [submitSeq, setSubmitSeq] = useState(0);
  const [composerFocused, setComposerFocused] = useState(false);
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false);
  const [modelTriggerHovered, setModelTriggerHovered] = useState(false);
  const [hoveredModelKey, setHoveredModelKey] = useState<string | null>(null);
  const [modelSearch, setModelSearch] = useState("");
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const userCommandHistory = useMemo(
    () =>
      messages
        .filter((m) => m.role === "user")
        .map((m) => m.content.replace(/\[\[ref:([^\]]+)\]\]/g, "$1").trim())
        .filter(Boolean),
    [messages],
  );

  const handleCopyMessage = (msgId: string, rawContent: string) => {
    if (!navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(rawContent).then(() => {
      setCopiedMsgId(msgId);
      window.setTimeout(() => {
        setCopiedMsgId((prev) => (prev === msgId ? null : prev));
      }, 1500);
    });
  };

  const isMac =
    typeof navigator !== "undefined" &&
    /mac/i.test(navigator.platform || navigator.userAgent);
  const sendShortcutLabel = isMac
    ? "Enter，⌘ + Enter 换行"
    : "Enter，Ctrl + Enter 换行";

  const userInitial = useMemo(() => {
    const label = (user?.username || "").trim();
    return label ? label.slice(0, 1).toUpperCase() : "";
  }, [user?.username]);

  const modelOptionsQuery = useQuery({
    queryKey: ["model-options", "chat"],
    queryFn: () => fetchModelOptions({ modelType: "chat" }),
  });

  const effectiveGroups = useMemo(
    () => modelOptionsQuery.data ?? [],
    [modelOptionsQuery.data],
  );

  const activeModelName = useMemo(() => {
    if (!model) return "";
    for (const group of effectiveGroups) {
      const found = group.models.find(
        (m) => m.providerId === model.providerId && m.modelId === model.modelId,
      );
      if (found) return found.name;
    }
    return model.modelId;
  }, [effectiveGroups, model]);

  const filteredGroups = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return effectiveGroups;
    return effectiveGroups
      .map((group) => ({
        ...group,
        models: group.models.filter((item) =>
          `${group.providerName} ${item.name} ${item.modelId}`
            .toLowerCase()
            .includes(q),
        ),
      }))
      .filter((group) => group.models.length > 0);
  }, [effectiveGroups, modelSearch]);

  // Auto-select the first real configured model only after options finish loading,
  // and replace stale/removed selections with a valid model.
  useEffect(() => {
    if (!modelOptionsQuery.isSuccess) return;
    if (model) {
      const stillValid = effectiveGroups.some((group) =>
        group.models.some(
          (item) =>
            item.providerId === model.providerId &&
            item.modelId === model.modelId,
        ),
      );
      if (stillValid) return;
    }
    const first = effectiveGroups[0]?.models[0];
    if (first) {
      onModelChange(
        {
          providerId: first.providerId,
          modelId: first.modelId,
        },
        "auto",
      );
    } else if (model) {
      onModelChange(undefined, "auto");
    }
  }, [modelOptionsQuery.isSuccess, model, effectiveGroups, onModelChange]);

  // Allow pressing Escape to stop streaming generation, matching mainstream AI tools
  useEffect(() => {
    if (!loading || !onStop) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !event.isComposing
      ) {
        event.preventDefault();
        onStop();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [loading, onStop]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll to bottom whenever messages or loading changes
  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, loading]);

  const handleComposerSubmit = (
    serializedText: string,
    usedRefIds: string[],
  ) => {
    if (!serializedText || loading || !canWrite) return;
    setClearSeq((s) => s + 1);
    onSend(serializedText, usedRefIds);
  };

  const renderMessageContent = (content: string) => {
    const parts = content.split(/(\[\[ref:[^\]]+\]\])/g);
    let offset = 0;
    return parts.map((part) => {
      const key = `${offset}-${part.length}`;
      offset += part.length;
      const match = /^\[\[ref:([^\]]+)\]\]$/.exec(part);
      if (match?.[1]) {
        return (
          <span
            key={`ref-${key}`}
            style={{
              display: "inline-flex",
              alignItems: "center",
              margin: "0 2px",
              padding: "0 6px",
              height: 20,
              lineHeight: "18px",
              borderRadius: 4,
              fontSize: 12,
              fontVariantNumeric: "tabular-nums",
              background: token.colorFillTertiary,
              border: `1px solid ${token.colorBorderSecondary}`,
              color: token.colorText,
            }}
          >
            {match[1]}
          </span>
        );
      }
      return <span key={`txt-${key}`}>{part}</span>;
    });
  };

  const quickActions =
    customQuickActions ??
    (isRefining
      ? [t("playbooks.sop.quickStructure"), t("playbooks.sop.quickEdgeCases")]
      : [t("playbooks.sop.quickDraftOrder"), t("playbooks.sop.quickDraftCsv")]);

  const renderAiAvatar = () => (
    <div
      style={{
        width: 28,
        height: 28,
        borderRadius: 8,
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: ai.softBg,
        border: `1px solid ${ai.softBorder}`,
      }}
    >
      <AiSparkleIcon size={16} tone="gradient" />
    </div>
  );

  const renderUserAvatar = () => (
    <div
      style={{
        width: 28,
        height: 28,
        borderRadius: 8,
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: token.colorPrimary,
        color: "#ffffff",
        fontSize: 12,
        fontWeight: 600,
        userSelect: "none",
      }}
    >
      {userInitial || <UserOutlined style={{ fontSize: 13 }} />}
    </div>
  );

  return (
    <Card
      title={
        <Space size={6}>
          <span style={{ display: "inline-flex" }}>
            <AiSparkleIcon tone="gradient" />
          </span>
          <span>{t("playbooks.sop.aiSidebarTitle")}</span>
        </Space>
      }
      extra={
        <Space size={2}>
          <Tooltip title={t("playbooks.sop.aiClearContextTooltip")}>
            <Button
              type="text"
              size="small"
              icon={<ClearOutlined />}
              aria-label={t("playbooks.sop.aiClearContextTooltip")}
              disabled={loading}
              onClick={() => {
                modal.confirm({
                  title: t("playbooks.sop.aiClearContextTooltip"),
                  content: t("playbooks.sop.aiClearContextConfirm"),
                  okButtonProps: { danger: true },
                  onOk: onClearChat,
                });
              }}
            />
          </Tooltip>
          <Button
            type="text"
            size="small"
            icon={<MenuUnfoldOutlined />}
            onClick={onClose}
          />
        </Space>
      }
      style={{
        width,
        flexShrink: 0,
        height: "100%",
        display: "flex",
        flexDirection: "column",
        borderRadius: token.borderRadiusLG,
      }}
      styles={{
        header: { minHeight: 48, padding: "0 16px", flexShrink: 0 },
        body: {
          flex: 1,
          minHeight: 0,
          padding: 0,
          display: "flex",
          flexDirection: "column",
        },
      }}
    >
      {/* Chat Messages */}
      <div
        ref={scrollRef}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: 14,
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        {messages.length === 0 ? (
          <div
            style={{
              marginTop: 12,
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
              {renderAiAvatar()}
              <div
                style={{
                  flex: 1,
                  padding: "8px 12px",
                  borderRadius: "4px 12px 12px 12px",
                  background: token.colorFillAlter,
                  border: `1px solid ${token.colorBorderSecondary}`,
                  fontSize: 13,
                  lineHeight: "20px",
                  color: token.colorTextSecondary,
                }}
              >
                {welcomeText ??
                  (isRefining
                    ? t("playbooks.sop.aiSidebarWelcomeRefine")
                    : t("playbooks.sop.aiSidebarWelcomeDraft"))}
              </div>
            </div>

            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 6,
                paddingLeft: 38,
              }}
            >
              {quickActions.map((label) => (
                <Button
                  key={label}
                  size="small"
                  disabled={loading || !canWrite}
                  style={{
                    textAlign: "left",
                    justifyContent: "flex-start",
                    height: "auto",
                    padding: "6px 10px",
                    whiteSpace: "normal",
                    borderRadius: token.borderRadius,
                  }}
                  onClick={() => onSend(label, [])}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isUser = msg.role === "user";
            const isLast = idx === messages.length - 1;
            return (
              <div
                key={msg.id}
                style={{
                  display: "flex",
                  flexDirection: isUser ? "row-reverse" : "row",
                  alignItems: "flex-start",
                  gap: 10,
                }}
              >
                {isUser ? renderUserAvatar() : renderAiAvatar()}

                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: isUser ? "flex-end" : "flex-start",
                    gap: 4,
                    maxWidth: "calc(100% - 42px)",
                  }}
                >
                  <div
                    style={{
                      padding: "8px 12px",
                      borderRadius: isUser
                        ? "12px 4px 12px 12px"
                        : "4px 12px 12px 12px",
                      background: isUser
                        ? token.colorPrimaryBg
                        : token.colorFillAlter,
                      border: `1px solid ${
                        isUser
                          ? token.colorPrimaryBorder
                          : token.colorBorderSecondary
                      }`,
                      fontSize: 13,
                      lineHeight: "20px",
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      color: token.colorText,
                    }}
                  >
                    {isUser ? (
                      renderMessageContent(msg.content)
                    ) : (
                      <SopMarkdownPreview
                        content={msg.content}
                        variant="compact"
                      />
                    )}
                    {!isUser &&
                      isLast &&
                      hasPendingDiff &&
                      pendingHunkCount > 0 && (
                        <div style={{ marginTop: 6 }}>
                          <Tag
                            color="processing"
                            style={{ marginInlineEnd: 0, fontSize: 11 }}
                          >
                            {t("playbooks.sop.diffPendingCount", {
                              count: pendingHunkCount,
                            })}
                          </Tag>
                        </div>
                      )}
                  </div>
                  {!isUser && msg.content.trim() && (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        paddingLeft: 2,
                        flexWrap: "wrap",
                      }}
                    >
                      <Tooltip
                        title={copiedMsgId === msg.id ? "已复制" : "复制原文"}
                      >
                        <Button
                          type="text"
                          size="small"
                          aria-label="复制原文"
                          icon={
                            copiedMsgId === msg.id ? (
                              <CheckOutlined
                                style={{
                                  fontSize: 12,
                                  color: token.colorSuccess,
                                }}
                              />
                            ) : (
                              <CopyOutlined
                                style={{
                                  fontSize: 12,
                                  color: token.colorTextTertiary,
                                }}
                              />
                            )
                          }
                          onClick={() => handleCopyMessage(msg.id, msg.content)}
                          style={{
                            width: 24,
                            height: 22,
                            padding: 0,
                          }}
                        />
                      </Tooltip>
                      {msg.metadata && (
                        <Tooltip
                          title={
                            <div style={{ fontSize: 12, lineHeight: 1.6 }}>
                              {msg.metadata.modelId && (
                                <div>模型：{msg.metadata.modelId}</div>
                              )}
                              {typeof msg.metadata.inputTokens === "number" && (
                                <div>
                                  输入 Token：{msg.metadata.inputTokens}
                                </div>
                              )}
                              {typeof msg.metadata.outputTokens ===
                                "number" && (
                                <div>
                                  输出 Token：{msg.metadata.outputTokens}
                                </div>
                              )}
                              {typeof msg.metadata.totalTokens === "number" && (
                                <div>
                                  总计 Token：{msg.metadata.totalTokens}
                                </div>
                              )}
                              {typeof msg.metadata.durationMs === "number" && (
                                <div>
                                  耗时：
                                  {formatDurationMs(msg.metadata.durationMs)}
                                </div>
                              )}
                            </div>
                          }
                        >
                          <Text
                            type="secondary"
                            style={{
                              fontSize: 11,
                              color: token.colorTextQuaternary,
                              fontVariantNumeric: "tabular-nums",
                            }}
                          >
                            {[
                              msg.metadata.modelId,
                              typeof msg.metadata.totalTokens === "number"
                                ? `${formatTokenCount(msg.metadata.totalTokens)} tok`
                                : null,
                              typeof msg.metadata.durationMs === "number"
                                ? formatDurationMs(msg.metadata.durationMs)
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </Text>
                        </Tooltip>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {loading &&
          (streamingStatus !== "replying" ||
            messages[messages.length - 1]?.role !== "assistant" ||
            !messages[messages.length - 1]?.content) && (
            <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
              {renderAiAvatar()}
              <div
                style={{
                  padding: "8px 12px",
                  borderRadius: "4px 12px 12px 12px",
                  background: token.colorFillAlter,
                  border: `1px solid ${token.colorBorderSecondary}`,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <Spin size="small" />
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {streamingStatus === "compacting"
                    ? "上下文压缩中…"
                    : streamingStatus === "updating_doc"
                      ? "正在生成文档变更…"
                      : t("playbooks.sop.aiThinking")}
                </Text>
              </div>
            </div>
          )}
      </div>

      {/* Bottom IDE-style Composer */}
      <div
        style={{
          padding: 12,
          borderTop: `1px solid ${token.colorBorderSecondary}`,
          background: token.colorBgContainer,
          flexShrink: 0,
        }}
      >
        <div
          style={{
            border: `1px solid ${
              composerFocused ? token.colorBorder : token.colorBorderSecondary
            }`,
            borderRadius: token.borderRadiusLG,
            padding: "8px 10px 8px",
            background: token.colorBgContainer,
            transition: "border-color 0.2s ease",
          }}
        >
          <SopInlineComposer
            references={references}
            pendingInsert={pendingInsert}
            disabled={!canWrite || loading}
            commandHistory={userCommandHistory}
            placeholder={t("playbooks.sop.aiComposerPlaceholder", {
              shortcut: sendShortcutLabel,
            })}
            onFocusChange={setComposerFocused}
            onContentChange={setHasInput}
            onFocusReference={(refId) => {
              const target = references.find((r) => r.id === refId);
              if (target) onFocusReference(target);
            }}
            onRemoveReference={onRemoveReference}
            onSubmit={handleComposerSubmit}
            clearSeq={clearSeq}
            submitSeq={submitSeq}
          />

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              marginTop: 8,
              paddingTop: 6,
              borderTop: `1px solid ${token.colorBorderSecondary}`,
            }}
          >
            <Popover
              trigger="click"
              placement="topLeft"
              arrow={false}
              open={modelPopoverOpen}
              onOpenChange={(open) => {
                if (!canWrite || loading) return;
                setModelPopoverOpen(open);
                if (!open) setModelSearch("");
              }}
              styles={{ body: { padding: 8, width: 236 } }}
              content={
                <div
                  style={{ display: "flex", flexDirection: "column", gap: 6 }}
                >
                  <Input
                    size="small"
                    variant="filled"
                    prefix={
                      <SearchOutlined
                        style={{ color: token.colorTextQuaternary }}
                      />
                    }
                    value={modelSearch}
                    onChange={(e) => setModelSearch(e.target.value)}
                    placeholder={t("models.selector.placeholder")}
                    allowClear
                  />
                  <div style={{ maxHeight: 220, overflowY: "auto" }}>
                    {filteredGroups.map((group) => (
                      <div key={group.providerId} style={{ marginBottom: 4 }}>
                        <div
                          style={{
                            padding: "4px 8px 2px",
                            fontSize: 11,
                            color: token.colorTextQuaternary,
                            userSelect: "none",
                          }}
                        >
                          {group.providerName}
                        </div>
                        {group.models.map((item) => {
                          const key = `${item.providerId}::${item.modelId}`;
                          const isSelected =
                            model?.providerId === item.providerId &&
                            model?.modelId === item.modelId;
                          const isHovered = hoveredModelKey === key;
                          return (
                            <button
                              key={key}
                              type="button"
                              onMouseEnter={() => setHoveredModelKey(key)}
                              onMouseLeave={() => setHoveredModelKey(null)}
                              onClick={() => {
                                onModelChange(
                                  {
                                    providerId: item.providerId,
                                    modelId: item.modelId,
                                  },
                                  "user",
                                );
                                setModelPopoverOpen(false);
                                setModelSearch("");
                              }}
                              style={{
                                width: "100%",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 8,
                                border: "none",
                                cursor: "pointer",
                                padding: "5px 8px",
                                borderRadius: token.borderRadiusSM,
                                background: isSelected
                                  ? token.colorPrimaryBg
                                  : isHovered
                                    ? token.colorFillTertiary
                                    : "transparent",
                                color: isSelected
                                  ? token.colorPrimary
                                  : token.colorText,
                                fontSize: 12,
                                lineHeight: "18px",
                                textAlign: "left",
                                transition: "background 0.15s ease",
                              }}
                            >
                              <span
                                style={{
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {item.name}
                              </span>
                              {isSelected && (
                                <CheckOutlined
                                  style={{
                                    fontSize: 11,
                                    flexShrink: 0,
                                    color: token.colorPrimary,
                                  }}
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              }
            >
              <button
                type="button"
                disabled={!canWrite || loading}
                onMouseEnter={() => setModelTriggerHovered(true)}
                onMouseLeave={() => setModelTriggerHovered(false)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  maxWidth: 220,
                  height: 26,
                  padding: "0 8px",
                  marginLeft: -4,
                  border: "none",
                  borderRadius: token.borderRadiusSM,
                  cursor: !canWrite || loading ? "not-allowed" : "pointer",
                  background:
                    modelPopoverOpen || modelTriggerHovered
                      ? token.colorFillTertiary
                      : "transparent",
                  color:
                    modelPopoverOpen || modelTriggerHovered
                      ? token.colorText
                      : token.colorTextSecondary,
                  fontSize: 12,
                  fontWeight: 400,
                  transition: "background 0.16s ease, color 0.16s ease",
                }}
              >
                <span
                  style={{
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {activeModelName || t("models.selector.placeholder")}
                </span>
                <DownOutlined
                  style={{
                    fontSize: 10,
                    flexShrink: 0,
                    color: token.colorTextQuaternary,
                    transform: modelPopoverOpen
                      ? "rotate(180deg)"
                      : "rotate(0deg)",
                    transition: "transform 0.18s ease",
                  }}
                />
              </button>
            </Popover>
            {loading && onStop ? (
              <Tooltip title="停止生成 (Esc)">
                <Button
                  type="text"
                  size="small"
                  aria-label="停止生成"
                  onClick={onStop}
                  style={{
                    width: 24,
                    height: 24,
                    padding: 0,
                    borderRadius: "50%",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background: token.colorText,
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 2,
                      background: token.colorBgContainer,
                    }}
                  />
                </Button>
              </Tooltip>
            ) : (
              <Button
                type="primary"
                size="small"
                icon={<ArrowUpOutlined />}
                disabled={!canWrite || loading || !hasInput}
                onClick={() => setSubmitSeq((s) => s + 1)}
              />
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}
