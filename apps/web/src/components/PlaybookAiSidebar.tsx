import {
  ApiOutlined,
  ArrowUpOutlined,
  CheckOutlined,
  ClearOutlined,
  CopyOutlined,
  DownOutlined,
  FunctionOutlined,
  MenuUnfoldOutlined,
  SearchOutlined,
  ThunderboltOutlined,
  UserOutlined,
} from "@ant-design/icons";
import {
  type ModelRef,
  type PlaybookAiMention,
  type PlaybookAiMessageMetadata,
  formatPlaybookModelAlias,
} from "@pc/shared";
import { useQuery } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Card,
  Empty,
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
import { listMockConnectors } from "../api/connectors.ts";
import { fetchPlaybooks } from "../api/playbooks.ts";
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

export interface PlaybookAiSidebarProps {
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
  onSend: (
    prompt: string,
    usedRefIds: string[],
    mentions?: PlaybookAiMention[],
  ) => void;
  onClearChat: () => void;
  onClose: () => void;
}

export function PlaybookAiSidebar({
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
}: PlaybookAiSidebarProps) {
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
  const [mentionPickerOpen, setMentionPickerOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState("");
  const [mentionActiveIdx, setMentionActiveIdx] = useState(0);
  const [pendingMentionInsert, setPendingMentionInsert] = useState<{
    item: PlaybookAiMention;
    seq: number;
  } | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const mentionItemRefs = useRef<Array<HTMLButtonElement | null>>([]);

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
  const newlineShortcutLabel = isMac ? "⌘ + Enter" : "Ctrl + Enter";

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

  // Keep the keyboard-selected @ mention item visible inside the scrollable popup
  useEffect(() => {
    if (!mentionPickerOpen) return;
    mentionItemRefs.current[mentionActiveIdx]?.scrollIntoView({
      block: "nearest",
    });
  }, [mentionPickerOpen, mentionActiveIdx]);

  const mentionConnectorsQuery = useQuery({
    queryKey: ["ai-mention-connectors"],
    queryFn: () =>
      listMockConnectors({
        status: "enabled",
        usableOnly: true,
        page: 1,
        pageSize: 100,
      }),
    enabled: mentionPickerOpen,
    staleTime: 30_000,
  });

  const mentionPlaybooksQuery = useQuery({
    queryKey: ["ai-mention-playbooks"],
    queryFn: () =>
      fetchPlaybooks({
        status: "published",
        page: 1,
        pageSize: 100,
      }),
    enabled: mentionPickerOpen,
    staleTime: 30_000,
  });

  const mentionModelsQuery = useQuery({
    queryKey: ["ai-mention-models"],
    queryFn: () => fetchModelOptions({ modelType: "chat" }),
    enabled: mentionPickerOpen,
    staleTime: 30_000,
  });

  const mentionKw = mentionQuery.trim().toLowerCase();
  const mentionConnectors = useMemo(
    () =>
      (mentionConnectorsQuery.data?.items ?? []).filter(
        (c) =>
          c.activeVersion !== null &&
          (!mentionKw ||
            c.name.toLowerCase().includes(mentionKw) ||
            c.code.toLowerCase().includes(mentionKw)),
      ),
    [mentionConnectorsQuery.data, mentionKw],
  );
  const mentionPlaybooks = useMemo(
    () =>
      (mentionPlaybooksQuery.data?.items ?? []).filter(
        (p) =>
          p.publishedVersionNumber !== null &&
          (!mentionKw ||
            p.name.toLowerCase().includes(mentionKw) ||
            p.code.toLowerCase().includes(mentionKw)),
      ),
    [mentionPlaybooksQuery.data, mentionKw],
  );
  const mentionModels = useMemo(
    () =>
      (mentionModelsQuery.data ?? [])
        .flatMap((g) => g.models)
        .filter(
          (m) =>
            !mentionKw ||
            m.name.toLowerCase().includes(mentionKw) ||
            m.modelId.toLowerCase().includes(mentionKw) ||
            m.providerName.toLowerCase().includes(mentionKw) ||
            m.providerCode.toLowerCase().includes(mentionKw),
        ),
    [mentionModelsQuery.data, mentionKw],
  );

  const flatMentionOptions = useMemo<PlaybookAiMention[]>(
    () => [
      ...mentionConnectors.map((c) => ({
        kind: "connector" as const,
        id: c.id,
        code: c.code,
        name: c.name,
        version: c.activeVersion ?? undefined,
      })),
      ...mentionPlaybooks.map((p) => ({
        kind: "playbook" as const,
        id: p.id,
        code: p.code,
        name: p.name,
        version: p.publishedVersionNumber ?? undefined,
      })),
      ...mentionModels.map((m) => ({
        kind: "model" as const,
        id: formatPlaybookModelAlias(m.modelId, m.providerCode),
        code: formatPlaybookModelAlias(m.modelId, m.providerCode),
        name: m.name,
        providerId: m.providerId,
        providerCode: m.providerCode,
        modelId: m.modelId,
      })),
    ],
    [mentionConnectors, mentionPlaybooks, mentionModels],
  );

  const insertMentionItem = (item: PlaybookAiMention) => {
    setPendingMentionInsert((prev) => ({
      item,
      seq: (prev?.seq ?? 0) + 1,
    }));
    setMentionPickerOpen(false);
    setMentionQuery("");
  };

  const handleMentionKeyDown = (
    key: "ArrowUp" | "ArrowDown" | "Enter" | "Escape",
  ): boolean => {
    if (!mentionPickerOpen) return false;
    if (key === "Escape") {
      setMentionPickerOpen(false);
      return true;
    }
    if (flatMentionOptions.length === 0) return false;
    if (key === "ArrowDown") {
      setMentionActiveIdx((i) => (i + 1) % flatMentionOptions.length);
      return true;
    }
    if (key === "ArrowUp") {
      setMentionActiveIdx(
        (i) => (i - 1 + flatMentionOptions.length) % flatMentionOptions.length,
      );
      return true;
    }
    if (key === "Enter") {
      const target = flatMentionOptions[mentionActiveIdx];
      if (target) insertMentionItem(target);
      return true;
    }
    return false;
  };

  const handleComposerSubmit = (
    serializedText: string,
    usedRefIds: string[],
    mentions: PlaybookAiMention[],
  ) => {
    if ((!serializedText && mentions.length === 0) || loading || !canWrite)
      return;
    setClearSeq((s) => s + 1);
    setMentionPickerOpen(false);
    setMentionQuery("");
    onSend(
      serializedText,
      usedRefIds,
      mentions.length > 0 ? mentions : undefined,
    );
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
        color: token.colorTextLightSolid,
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
                        title={
                          copiedMsgId === msg.id
                            ? t("playbooks.ai.copied")
                            : t("playbooks.ai.copyRaw")
                        }
                      >
                        <Button
                          type="text"
                          size="small"
                          aria-label={t("playbooks.ai.copyRaw")}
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
                                <div>
                                  {t("playbooks.ai.metaModel", {
                                    value: msg.metadata.modelId,
                                  })}
                                </div>
                              )}
                              {typeof msg.metadata.inputTokens === "number" && (
                                <div>
                                  {t("playbooks.ai.metaInputTokens", {
                                    value: msg.metadata.inputTokens,
                                  })}
                                </div>
                              )}
                              {typeof msg.metadata.outputTokens ===
                                "number" && (
                                <div>
                                  {t("playbooks.ai.metaOutputTokens", {
                                    value: msg.metadata.outputTokens,
                                  })}
                                </div>
                              )}
                              {typeof msg.metadata.totalTokens === "number" && (
                                <div>
                                  {t("playbooks.ai.metaTotalTokens", {
                                    value: msg.metadata.totalTokens,
                                  })}
                                </div>
                              )}
                              {typeof msg.metadata.durationMs === "number" && (
                                <div>
                                  {t("playbooks.ai.metaDuration", {
                                    value: formatDurationMs(
                                      msg.metadata.durationMs,
                                    ),
                                  })}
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
                    ? t("playbooks.ai.statusCompacting")
                    : streamingStatus === "updating_doc"
                      ? t("playbooks.ai.statusUpdatingDoc")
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
            position: "relative",
            border: `1px solid ${
              composerFocused ? token.colorBorder : token.colorBorderSecondary
            }`,
            borderRadius: token.borderRadiusLG,
            padding: "8px 10px 8px",
            background: token.colorBgContainer,
            transition: "border-color 0.2s ease",
          }}
        >
          {mentionPickerOpen && (
            <div
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: "calc(100% + 6px)",
                zIndex: 20,
                maxHeight: 360,
                overflowY: "auto",
                padding: 6,
                borderRadius: token.borderRadiusLG,
                background: token.colorBgElevated,
                border: `1px solid ${token.colorBorderSecondary}`,
                boxShadow: token.boxShadowSecondary,
              }}
            >
              {flatMentionOptions.length === 0 ? (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={t("playbooks.ai.mentionEmpty")}
                  style={{ marginBlock: 12 }}
                />
              ) : (
                <>
                  {mentionConnectors.length > 0 && (
                    <div style={{ marginBottom: 4 }}>
                      <div
                        style={{
                          padding: "4px 8px 2px",
                          fontSize: 11,
                          color: token.colorTextQuaternary,
                        }}
                      >
                        {t("menu.connectors")}
                      </div>
                      {mentionConnectors.map((c, idx) => {
                        const active = idx === mentionActiveIdx;
                        const item: PlaybookAiMention = {
                          kind: "connector",
                          id: c.id,
                          code: c.code,
                          name: c.name,
                          version: c.activeVersion ?? undefined,
                        };
                        return (
                          <button
                            key={c.id}
                            ref={(el) => {
                              mentionItemRefs.current[idx] = el;
                            }}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onMouseEnter={() => setMentionActiveIdx(idx)}
                            onClick={() => insertMentionItem(item)}
                            style={{
                              width: "100%",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 8,
                              border: "none",
                              cursor: "pointer",
                              padding: "6px 8px",
                              borderRadius: token.borderRadiusSM,
                              background: active
                                ? token.colorPrimaryBg
                                : "transparent",
                              color: active
                                ? token.colorPrimary
                                : token.colorText,
                              fontSize: 12.5,
                              textAlign: "left",
                            }}
                          >
                            <Space size={6} style={{ minWidth: 0 }}>
                              <ApiOutlined />
                              <span
                                style={{
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {c.name}
                              </span>
                              <Text type="secondary" style={{ fontSize: 11 }}>
                                {c.code}
                              </Text>
                            </Space>
                            <Tag style={{ marginInlineEnd: 0 }}>
                              v{c.activeVersion}
                            </Tag>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {mentionPlaybooks.length > 0 && (
                    <div>
                      <div
                        style={{
                          padding: "4px 8px 2px",
                          fontSize: 11,
                          color: token.colorTextQuaternary,
                        }}
                      >
                        {t("menu.playbooks")}
                      </div>
                      {mentionPlaybooks.map((p, idx) => {
                        const flatIdx = mentionConnectors.length + idx;
                        const active = flatIdx === mentionActiveIdx;
                        const item: PlaybookAiMention = {
                          kind: "playbook",
                          id: p.id,
                          code: p.code,
                          name: p.name,
                          version: p.publishedVersionNumber ?? undefined,
                        };
                        return (
                          <button
                            key={p.id}
                            ref={(el) => {
                              mentionItemRefs.current[flatIdx] = el;
                            }}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onMouseEnter={() => setMentionActiveIdx(flatIdx)}
                            onClick={() => insertMentionItem(item)}
                            style={{
                              width: "100%",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 8,
                              border: "none",
                              cursor: "pointer",
                              padding: "6px 8px",
                              borderRadius: token.borderRadiusSM,
                              background: active
                                ? token.colorPrimaryBg
                                : "transparent",
                              color: active
                                ? token.colorPrimary
                                : token.colorText,
                              fontSize: 12.5,
                              textAlign: "left",
                            }}
                          >
                            <Space size={6} style={{ minWidth: 0 }}>
                              <FunctionOutlined />
                              <span
                                style={{
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {p.name}
                              </span>
                              <Text type="secondary" style={{ fontSize: 11 }}>
                                {p.code}
                              </Text>
                            </Space>
                            <Tag style={{ marginInlineEnd: 0 }}>
                              v{p.publishedVersionNumber}
                            </Tag>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {mentionModels.length > 0 && (
                    <div
                      style={{
                        marginTop:
                          mentionConnectors.length > 0 ||
                          mentionPlaybooks.length > 0
                            ? 4
                            : 0,
                      }}
                    >
                      <div
                        style={{
                          padding: "4px 8px 2px",
                          fontSize: 11,
                          color: token.colorTextQuaternary,
                        }}
                      >
                        {t("playbooks.ai.mentionModels")}
                      </div>
                      {mentionModels.map((m, idx) => {
                        const ref = formatPlaybookModelAlias(
                          m.modelId,
                          m.providerCode,
                        );
                        const flatIdx =
                          mentionConnectors.length +
                          mentionPlaybooks.length +
                          idx;
                        const active = flatIdx === mentionActiveIdx;
                        const item: PlaybookAiMention = {
                          kind: "model",
                          id: ref,
                          code: ref,
                          name: m.name,
                          providerId: m.providerId,
                          providerCode: m.providerCode,
                          modelId: m.modelId,
                        };
                        return (
                          <button
                            key={ref}
                            ref={(el) => {
                              mentionItemRefs.current[flatIdx] = el;
                            }}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onMouseEnter={() => setMentionActiveIdx(flatIdx)}
                            onClick={() => insertMentionItem(item)}
                            style={{
                              width: "100%",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 8,
                              border: "none",
                              cursor: "pointer",
                              padding: "6px 8px",
                              borderRadius: token.borderRadiusSM,
                              background: active
                                ? token.colorPrimaryBg
                                : "transparent",
                              color: active
                                ? token.colorPrimary
                                : token.colorText,
                              fontSize: 12.5,
                              textAlign: "left",
                            }}
                          >
                            <Space size={6} style={{ minWidth: 0 }}>
                              <ThunderboltOutlined />
                              <span
                                style={{
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {m.name}
                              </span>
                              <Text type="secondary" style={{ fontSize: 11 }}>
                                {m.modelId}
                              </Text>
                            </Space>
                            <Tag style={{ marginInlineEnd: 0 }}>
                              {m.providerCode}
                            </Tag>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
          <SopInlineComposer
            references={references}
            pendingInsert={pendingInsert}
            pendingMentionInsert={pendingMentionInsert}
            mentionPickerOpen={mentionPickerOpen}
            disabled={!canWrite || loading}
            commandHistory={userCommandHistory}
            placeholder={t("playbooks.sop.aiComposerPlaceholder", {
              newlineShortcut: newlineShortcutLabel,
            })}
            onFocusChange={setComposerFocused}
            onContentChange={setHasInput}
            onFocusReference={(refId) => {
              const target = references.find((r) => r.id === refId);
              if (target) onFocusReference(target);
            }}
            onRemoveReference={onRemoveReference}
            onMentionStateChange={({ open, query }) => {
              if (open !== mentionPickerOpen || query !== mentionQuery) {
                setMentionActiveIdx(0);
              }
              setMentionPickerOpen(open);
              setMentionQuery(query);
            }}
            onMentionKeyDown={handleMentionKeyDown}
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
            <Space size={2} style={{ minWidth: 0 }}>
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
            </Space>
            {loading && onStop ? (
              <Tooltip title={t("playbooks.ai.stopTooltip")}>
                <Button
                  type="text"
                  size="small"
                  aria-label={t("playbooks.ai.stop")}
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
