import {
  ArrowUpOutlined,
  CheckOutlined,
  ClearOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownOutlined,
  HistoryOutlined,
  MenuUnfoldOutlined,
  PlusOutlined,
  SearchOutlined,
  UserOutlined,
} from "@ant-design/icons";
import type {
  ModelRef,
  PortalAgentCard,
  PortalAgentMessage,
  PortalAgentSessionSummary,
} from "@pc/shared";
import { useQuery } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Drawer,
  Input,
  Popconfirm,
  Popover,
  Space,
  Spin,
  Tooltip,
  Typography,
  theme,
} from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { fetchModelOptions } from "../api/admin.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import {
  clearPortalAgentMessages,
  listPortalAgentMessages,
  listPortalAgentSessions,
  streamPortalAgentChat,
} from "../api/portalAgent.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import { useThemeMode } from "../preferences/ThemeContext.tsx";
import { getAiAccentTokens } from "../utils/aiTheme.ts";
import { withTenantQuery } from "../utils/urlQuery.ts";
import { AiSparkleIcon } from "./AiSparkleIcon.tsx";
import { PortalAgentStepsTimeline } from "./PortalAgentCardView.tsx";
import { SopMarkdownPreview } from "./SopMarkdownPreview.tsx";

const { Text } = Typography;

const DRAWER_WIDTH_STORAGE_KEY = "playcraft.portalAgent.width";
const DEFAULT_DRAWER_WIDTH = 440;
const MIN_DRAWER_WIDTH = 360;
const MAX_DRAWER_WIDTH = 920;

function readSavedDrawerWidth(): number {
  if (typeof window === "undefined") return DEFAULT_DRAWER_WIDTH;
  const raw = Number(window.localStorage.getItem(DRAWER_WIDTH_STORAGE_KEY));
  if (!Number.isFinite(raw) || raw < MIN_DRAWER_WIDTH) {
    return DEFAULT_DRAWER_WIDTH;
  }
  return Math.min(raw, Math.min(MAX_DRAWER_WIDTH, window.innerWidth - 80));
}

export interface PortalAgentDrawerProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

export function PortalAgentDrawer({ open, onClose }: PortalAgentDrawerProps) {
  const { user } = useAuth();
  const { t } = useI18n();
  const { mode } = useThemeMode();
  const { token } = theme.useToken();
  const ai = getAiAccentTokens(mode);
  const { message, modal } = AntdApp.useApp();
  const navigate = useNavigate();

  const [drawerWidth, setDrawerWidth] = useState<number>(readSavedDrawerWidth);
  const [resizing, setResizing] = useState(false);
  const [resizeHovered, setResizeHovered] = useState(false);
  const [sessionId, setSessionId] = useState<string>("main");
  const [sessions, setSessions] = useState<PortalAgentSessionSummary[]>([]);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [messages, setMessages] = useState<PortalAgentMessage[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [draft, setDraft] = useState("");
  const [composerFocused, setComposerFocused] = useState(false);
  const [selectedModel, setSelectedModel] = useState<ModelRef | undefined>();
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false);
  const [modelTriggerHovered, setModelTriggerHovered] = useState(false);
  const [hoveredModelKey, setHoveredModelKey] = useState<string | null>(null);
  const [modelSearch, setModelSearch] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamingStatus, setStreamingStatus] = useState("");
  const [streamingText, setStreamingText] = useState("");
  const [streamingCards, setStreamingCards] = useState<PortalAgentCard[]>([]);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const bodyAnchorRef = useRef<HTMLDivElement | null>(null);

  const activeTenantCode = user?.currentTenant?.code ?? "";

  const userInitial = useMemo(() => {
    const label = (user?.username || "").trim();
    return label ? label.slice(0, 1).toUpperCase() : "";
  }, [user?.username]);

  const modelOptionsQuery = useQuery({
    queryKey: ["model-options", "chat"],
    queryFn: () => fetchModelOptions({ modelType: "chat" }),
    enabled: open,
  });

  const effectiveGroups = useMemo(
    () => modelOptionsQuery.data ?? [],
    [modelOptionsQuery.data],
  );

  const activeModelName = useMemo(() => {
    if (!selectedModel) return "";
    for (const group of effectiveGroups) {
      const found = group.models.find(
        (m) =>
          m.providerId === selectedModel.providerId &&
          m.modelId === selectedModel.modelId,
      );
      if (found) return found.name;
    }
    return selectedModel.modelId;
  }, [effectiveGroups, selectedModel]);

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

  useEffect(() => {
    if (!modelOptionsQuery.isSuccess) return;
    if (selectedModel) {
      const stillValid = effectiveGroups.some((group) =>
        group.models.some(
          (item) =>
            item.providerId === selectedModel.providerId &&
            item.modelId === selectedModel.modelId,
        ),
      );
      if (stillValid) return;
    }
    const first = effectiveGroups[0]?.models[0];
    if (first) {
      setSelectedModel({
        providerId: first.providerId,
        modelId: first.modelId,
      });
    } else if (selectedModel) {
      setSelectedModel(undefined);
    }
  }, [modelOptionsQuery.isSuccess, selectedModel, effectiveGroups]);

  const refreshSessions = () => {
    void listPortalAgentSessions()
      .then((res) => setSessions(res.items))
      .catch(() => {});
  };

  useEffect(() => {
    if (!open || !user?.tenantId) return;
    let cancelled = false;
    setLoadingHistory(true);
    Promise.all([listPortalAgentMessages(sessionId), listPortalAgentSessions()])
      .then(([msgRes, sessionRes]) => {
        if (cancelled) return;
        setMessages(msgRes.items);
        setSessions(sessionRes.items);
      })
      .catch((error) => {
        if (!cancelled) {
          message.error(
            resolveApiErrorMessage(error, t, "portalAgent.loadError"),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, user?.tenantId, sessionId, message, t]);

  const scrollMarker =
    messages.length + streamingText.length + streamingCards.length;

  useEffect(() => {
    const el = scrollRef.current;
    if (open && el && scrollMarker >= 0) {
      el.scrollTop = el.scrollHeight;
    }
  }, [open, scrollMarker]);

  useEffect(() => {
    if (!streaming) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !event.isComposing
      ) {
        event.preventDefault();
        abortRef.current?.abort();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [streaming]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleNavigate = (path: string) => {
    navigate(withTenantQuery(path, activeTenantCode));
    onClose();
  };

  const handleCopyMessage = (msgId: string, rawContent: string) => {
    if (!navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(rawContent).then(() => {
      setCopiedMsgId(msgId);
      window.setTimeout(() => {
        setCopiedMsgId((prev) => (prev === msgId ? null : prev));
      }, 1500);
    });
  };

  const resetStreamingState = () => {
    setStreamingStatus("");
    setStreamingText("");
    setStreamingCards([]);
  };

  const handleSend = async (explicitText?: string) => {
    const content = (explicitText ?? draft).trim();
    if (!content || streaming) return;

    if (!explicitText) setDraft("");
    setStreaming(true);
    resetStreamingState();

    const tempUserMsg: PortalAgentMessage = {
      id: `local-${Date.now()}`,
      role: "user",
      content,
      cards: [],
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, tempUserMsg]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamPortalAgentChat(
        { sessionId, message: content, model: selectedModel },
        {
          signal: controller.signal,
          onStatus: (status) => setStreamingStatus(status),
          onDelta: (delta) => setStreamingText((prev) => prev + delta),
          onCard: (card) => setStreamingCards((prev) => [...prev, card]),
          onDone: (savedMessage) => {
            setMessages((prev) => [...prev, savedMessage]);
            resetStreamingState();
            refreshSessions();
          },
          onError: (err) => {
            message.error(err.message || t("portalAgent.sendError"));
          },
        },
      );
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        message.error(
          resolveApiErrorMessage(error, t, "portalAgent.sendError"),
        );
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
      resetStreamingState();
    }
  };

  const handleNewSession = () => {
    if (streaming) return;
    const nextId = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    setSessionId(nextId);
    setMessages([]);
    resetStreamingState();
    setSessionsOpen(false);
  };

  const handleDeleteSession = async (targetSessionId: string) => {
    try {
      await clearPortalAgentMessages(targetSessionId);
      setSessions((prev) => prev.filter((item) => item.id !== targetSessionId));
      if (targetSessionId === sessionId) {
        setSessionId("main");
        setMessages([]);
        resetStreamingState();
      }
    } catch (error) {
      message.error(resolveApiErrorMessage(error, t, "portalAgent.clearError"));
    }
  };

  const handleClear = async () => {
    try {
      await clearPortalAgentMessages(sessionId);
      setMessages([]);
      resetStreamingState();
      refreshSessions();
    } catch (error) {
      message.error(resolveApiErrorMessage(error, t, "portalAgent.clearError"));
    }
  };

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

  const handleResizeStart = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = drawerWidth;
    const wrapperEl = bodyAnchorRef.current?.closest(
      ".ant-drawer-content-wrapper",
    ) as HTMLElement | null;
    setResizing(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    if (wrapperEl) {
      wrapperEl.style.transition = "none";
    }
    let latestWidth = startWidth;
    let rafId: number | null = null;

    const applyWidth = (width: number) => {
      if (wrapperEl) {
        wrapperEl.style.width = `${width}px`;
      }
    };

    const onMouseMove = (moveEvent: MouseEvent) => {
      const maxAllowed = Math.min(MAX_DRAWER_WIDTH, window.innerWidth - 80);
      latestWidth = Math.round(
        Math.min(
          maxAllowed,
          Math.max(MIN_DRAWER_WIDTH, startWidth + (startX - moveEvent.clientX)),
        ),
      );
      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          applyWidth(latestWidth);
        });
      }
    };

    const onMouseUp = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      applyWidth(latestWidth);
      if (wrapperEl) {
        wrapperEl.style.transition = "";
      }
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setResizing(false);
      setDrawerWidth(latestWidth);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      try {
        window.localStorage.setItem(
          DRAWER_WIDTH_STORAGE_KEY,
          String(latestWidth),
        );
      } catch {
        // Ignore storage errors (e.g. private mode quota)
      }
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  const quickActions = [
    t("portalAgent.quickDashboard"),
    t("portalAgent.quickPlaybooks"),
    t("portalAgent.quickFailures"),
  ];

  return (
    <Drawer
      open={open}
      onClose={onClose}
      closable={false}
      width={drawerWidth}
      destroyOnClose={false}
      title={
        <Space size={6}>
          <span style={{ display: "inline-flex" }}>
            <AiSparkleIcon tone="gradient" />
          </span>
          <span>{t("portalAgent.title")}</span>
        </Space>
      }
      extra={
        <Space size={2}>
          <Tooltip title={t("portalAgent.sessions.new")}>
            <Button
              type="text"
              size="small"
              icon={<PlusOutlined />}
              aria-label={t("portalAgent.sessions.new")}
              disabled={streaming}
              onClick={handleNewSession}
            />
          </Tooltip>
          <Popover
            trigger="click"
            placement="bottomRight"
            open={sessionsOpen}
            onOpenChange={(nextOpen) => {
              setSessionsOpen(nextOpen);
              if (nextOpen) refreshSessions();
            }}
            styles={{ body: { padding: 6, width: 240 } }}
            content={
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 2,
                  maxHeight: 280,
                  overflowY: "auto",
                }}
              >
                {sessions.length === 0 ? (
                  <Text
                    type="secondary"
                    style={{ fontSize: 12, padding: "8px 10px" }}
                  >
                    {t("portalAgent.sessions.empty")}
                  </Text>
                ) : (
                  sessions.map((item) => {
                    const active = item.id === sessionId;
                    return (
                      <div
                        key={item.id}
                        style={{
                          width: "100%",
                          borderRadius: token.borderRadiusSM,
                          background: active
                            ? token.colorPrimaryBg
                            : "transparent",
                          color: active ? token.colorPrimary : token.colorText,
                          padding: "4px 6px 4px 8px",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 6,
                          fontSize: 12,
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (!streaming) {
                              setSessionId(item.id);
                              setSessionsOpen(false);
                            }
                          }}
                          style={{
                            border: "none",
                            background: "transparent",
                            color: "inherit",
                            padding: "2px 0",
                            textAlign: "left",
                            cursor: "pointer",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            flex: 1,
                            minWidth: 0,
                          }}
                        >
                          {item.title}
                        </button>
                        <Space size={2} style={{ flexShrink: 0 }}>
                          <Text
                            type="secondary"
                            style={{
                              fontSize: 11,
                              fontVariantNumeric: "tabular-nums",
                            }}
                          >
                            {item.messageCount}
                          </Text>
                          <Popconfirm
                            title={t("portalAgent.sessions.deleteConfirm")}
                            okButtonProps={{ danger: true }}
                            onConfirm={(e) => {
                              e?.stopPropagation();
                              void handleDeleteSession(item.id);
                            }}
                            onCancel={(e) => e?.stopPropagation()}
                          >
                            <Button
                              type="text"
                              danger
                              size="small"
                              aria-label={t("portalAgent.sessions.delete")}
                              icon={<DeleteOutlined style={{ fontSize: 11 }} />}
                              onClick={(e) => e.stopPropagation()}
                              style={{ width: 20, height: 20, padding: 0 }}
                            />
                          </Popconfirm>
                        </Space>
                      </div>
                    );
                  })
                )}
              </div>
            }
          >
            <Tooltip title={t("portalAgent.sessions.history")}>
              <Button
                type="text"
                size="small"
                icon={<HistoryOutlined />}
                aria-label={t("portalAgent.sessions.history")}
                disabled={streaming}
              />
            </Tooltip>
          </Popover>
          <Tooltip title={t("playbooks.sop.aiClearContextTooltip")}>
            <Button
              type="text"
              size="small"
              icon={<ClearOutlined />}
              aria-label={t("playbooks.sop.aiClearContextTooltip")}
              disabled={streaming || messages.length === 0}
              onClick={() => {
                modal.confirm({
                  title: t("playbooks.sop.aiClearContextTooltip"),
                  content: t("portalAgent.clearConfirm"),
                  okButtonProps: { danger: true },
                  onOk: handleClear,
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
      styles={{
        wrapper: resizing ? { transition: "none" } : undefined,
        header: { height: 48, minHeight: 48, padding: "0 16px" },
        body: {
          position: "relative",
          display: "flex",
          flexDirection: "column",
          padding: 0,
          height: "100%",
        },
      }}
    >
      {/* Left-edge drag handle for manual width adjustment */}
      <div
        ref={bodyAnchorRef}
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={t("portalAgent.title")}
        onMouseDown={handleResizeStart}
        onMouseEnter={() => setResizeHovered(true)}
        onMouseLeave={() => setResizeHovered(false)}
        style={{
          position: "absolute",
          left: 0,
          top: -48,
          bottom: 0,
          width: 6,
          cursor: "col-resize",
          zIndex: 20,
          outline: "none",
          background:
            resizing || resizeHovered
              ? token.colorFillSecondary
              : "transparent",
          transition: "background 0.15s ease",
        }}
      />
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
        {loadingHistory ? (
          <div style={{ textAlign: "center", paddingBlock: 40 }}>
            <Spin />
          </div>
        ) : messages.length === 0 && !streaming ? (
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
                {t("portalAgent.welcome")}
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
                  disabled={streaming}
                  style={{
                    textAlign: "left",
                    justifyContent: "flex-start",
                    height: "auto",
                    padding: "6px 10px",
                    whiteSpace: "normal",
                    borderRadius: token.borderRadius,
                  }}
                  onClick={() => void handleSend(label)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === "user";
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
                    alignItems: isUser ? "flex-end" : "stretch",
                    gap: 6,
                    maxWidth: "calc(100% - 42px)",
                    minWidth: 0,
                  }}
                >
                  {!isUser && msg.cards.length > 0 && (
                    <PortalAgentStepsTimeline
                      cards={msg.cards}
                      onNavigate={handleNavigate}
                    />
                  )}

                  {msg.content && (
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
                        msg.content
                      ) : (
                        <SopMarkdownPreview
                          content={msg.content}
                          variant="compact"
                        />
                      )}
                    </div>
                  )}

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
                          style={{ width: 24, height: 22, padding: 0 }}
                        />
                      </Tooltip>
                      {msg.modelId && (
                        <Text
                          type="secondary"
                          style={{
                            fontSize: 11,
                            color: token.colorTextQuaternary,
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {msg.modelId}
                        </Text>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {streaming && (
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
            {renderAiAvatar()}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "stretch",
                gap: 6,
                maxWidth: "calc(100% - 42px)",
                minWidth: 0,
              }}
            >
              {streamingCards.length > 0 && (
                <PortalAgentStepsTimeline
                  cards={streamingCards}
                  onNavigate={handleNavigate}
                  activeStatus={!streamingText ? streamingStatus : undefined}
                />
              )}

              {streamingText ? (
                <div
                  style={{
                    padding: "8px 12px",
                    borderRadius: "4px 12px 12px 12px",
                    background: token.colorFillAlter,
                    border: `1px solid ${token.colorBorderSecondary}`,
                    fontSize: 13,
                    lineHeight: "20px",
                    color: token.colorText,
                  }}
                >
                  <SopMarkdownPreview
                    content={streamingText}
                    variant="compact"
                  />
                </div>
              ) : (
                <div
                  style={{
                    padding: "8px 12px",
                    borderRadius: "4px 12px 12px 12px",
                    background: token.colorFillAlter,
                    border: `1px solid ${token.colorBorderSecondary}`,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 8,
                    alignSelf: "flex-start",
                  }}
                >
                  <Spin size="small" />
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {streamingStatus || t("playbooks.sop.aiThinking")}
                  </Text>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom IDE-style Composer matching PlaybookAiSidebar */}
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
          <Input.TextArea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={() => setComposerFocused(true)}
            onBlur={() => setComposerFocused(false)}
            placeholder={t("portalAgent.placeholder")}
            autoSize={{ minRows: 2, maxRows: 8 }}
            variant="borderless"
            disabled={streaming}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void handleSend();
              }
            }}
            style={{ padding: 0, resize: "none", fontSize: 13 }}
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
              onOpenChange={(nextOpen) => {
                if (streaming) return;
                setModelPopoverOpen(nextOpen);
                if (!nextOpen) setModelSearch("");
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
                            selectedModel?.providerId === item.providerId &&
                            selectedModel?.modelId === item.modelId;
                          const isHovered = hoveredModelKey === key;
                          return (
                            <button
                              key={key}
                              type="button"
                              onMouseEnter={() => setHoveredModelKey(key)}
                              onMouseLeave={() => setHoveredModelKey(null)}
                              onClick={() => {
                                setSelectedModel({
                                  providerId: item.providerId,
                                  modelId: item.modelId,
                                });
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
                disabled={streaming}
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
                  cursor: streaming ? "not-allowed" : "pointer",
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

            {streaming ? (
              <Tooltip title={t("playbooks.ai.stopTooltip")}>
                <Button
                  type="text"
                  size="small"
                  aria-label={t("playbooks.ai.stop")}
                  onClick={() => abortRef.current?.abort()}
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
                disabled={!draft.trim()}
                onClick={() => void handleSend()}
              />
            )}
          </div>
        </div>
      </div>
    </Drawer>
  );
}
