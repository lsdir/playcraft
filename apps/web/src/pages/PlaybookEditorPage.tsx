import {
  ArrowRightOutlined,
  CheckCircleFilled,
  ClockCircleOutlined,
  CloseCircleFilled,
  CloudUploadOutlined,
  DiffOutlined,
  DownOutlined,
  FileTextOutlined,
  HistoryOutlined,
  MenuUnfoldOutlined,
  PlayCircleOutlined,
  RollbackOutlined,
  SettingOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import { PageContainer } from "@ant-design/pro-components";
import Editor, {
  DiffEditor,
  type Monaco,
  type OnMount,
} from "@monaco-editor/react";
import {
  type AdmissionGateStep,
  type ModelRef,
  PLAYBOOK_GATE_STAGES,
  type PlaybookAiMention,
  type PlaybookConnectorBinding,
  type PlaybookDependencyBinding,
  type PlaybookDetail,
  type PlaybookDiagram,
  type PlaybookGateStage,
  type PlaybookModelBinding,
  type PlaybookStatus,
  type PlaybookTestCase,
  type PlaybookVersionItem,
  areAllPlaybookStagesPassed,
  createEmptyStageGate,
  resolveCurrentPlaybookStage,
} from "@pc/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Card,
  Drawer,
  Dropdown,
  Empty,
  FloatButton,
  Form,
  Input,
  type MenuProps,
  Modal,
  Result,
  Space,
  Spin,
  Steps,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { fetchConnectors } from "../api/connectors.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import {
  type CodeVerificationResult,
  DEFAULT_TEMPLATE_CODE,
  type PlaybookAiStreamStatus,
  REQUIREMENTS_TEMPLATE,
  clearPlaybookAiMessages,
  confirmPlaybookStage,
  extractSchemasFromRequirementsWithAiRemote,
  fetchPlaybookAiMessages,
  fetchPlaybookDetail,
  generateDesignWithAiRemote,
  generateDiagramWithAiRemote,
  generateTestCasesWithAiRemote,
  loadLastUsedAiModel,
  publishPlaybook,
  restoreVersionToDraft,
  rollbackPlaybookVersion,
  runAdmissionGenerationRemote,
  saveLastUsedAiModel,
  streamDesignWithAiRemote,
  streamDevelopWithAiRemote,
  streamRequirementsWithAiRemote,
  testPlaybookDraftRemote,
  testReportToCodeVerificationResult,
  updatePlaybookDraft,
} from "../api/playbooks.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { AiSparkleIcon } from "../components/AiSparkleIcon.tsx";
import {
  CodeEditorCard,
  type CodeFloatingSelection,
} from "../components/CodeEditorCard.tsx";
import { ConnectorBindingsCard } from "../components/ConnectorBindingsCard.tsx";
import { ModelBindingsCard } from "../components/ModelBindingsCard.tsx";
import { ModelSelector } from "../components/ModelSelector.tsx";
import {
  PlaybookAiSidebar,
  type SopAiMessage,
  type SopAiReference,
} from "../components/PlaybookAiSidebar.tsx";
import { PlaybookBindingsCard } from "../components/PlaybookBindingsCard.tsx";
import { PlaybookDiagramCard } from "../components/PlaybookDiagramCard.tsx";
import { PlaybookIconPicker } from "../components/PlaybookIconPicker.tsx";
import {
  PlaybookTestWorkbench,
  type TestFailureFixPayload,
} from "../components/PlaybookTestWorkbench.tsx";
import { SchemaPanelCard } from "../components/SchemaPanelCard.tsx";
import { SopDiffReview } from "../components/SopDiffReview.tsx";
import { SopMarkdownPreview } from "../components/SopMarkdownPreview.tsx";
import { SopOutlinePane } from "../components/SopOutlinePane.tsx";
import {
  type SopViewMode,
  SopViewModeSwitcher,
} from "../components/SopViewModeSwitcher.tsx";
import { TestSuiteCard } from "../components/TestSuiteCard.tsx";
import { VersionTimeline } from "../components/VersionTimeline.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import { useThemeMode } from "../preferences/ThemeContext.tsx";
import type { MessageKey } from "../preferences/messages.ts";
import { getAiAccentTokens } from "../utils/aiTheme.ts";
import {
  type DiffHunk,
  acceptDiffHunk,
  computeLineDiff,
  rejectDiffHunk,
} from "../utils/lineDiff.ts";
import {
  type MarkdownHeading,
  extractMarkdownOutline,
  findActiveHeadingId,
} from "../utils/markdownOutline.ts";
import {
  CODE_FONT_FAMILY,
  MONACO_GUTTER_OPTIONS,
  SOP_PROSE_FONT_FAMILY,
  getPlaycraftMonacoTheme,
  registerPlaycraftMonacoThemes,
} from "../utils/monacoTheme.ts";
import { parseEnumParam, withTenantQuery } from "../utils/urlQuery.ts";

import {
  AI_SIDEBAR_OPEN_STORAGE_KEY,
  AI_WIDTH_STORAGE_KEY,
  DEFAULT_AI_WIDTH,
  DEFAULT_OUTLINE_WIDTH,
  type DiffModalState,
  type FloatingSelectionAction,
  MAX_AI_WIDTH,
  MAX_OUTLINE_WIDTH,
  MIN_AI_WIDTH,
  MIN_OUTLINE_WIDTH,
  MIN_SOP_CENTER_WIDTH,
  type MonacoCodeEditor,
  OUTLINE_OPEN_STORAGE_KEY,
  OUTLINE_WIDTH_STORAGE_KEY,
  PANEL_TRANSITION,
  type PendingSopDiff,
  STATUS_TAG_COLOR,
  STEP_KEYS,
  type SettingsFormValues,
  StepsFlowIcon,
  isSchemaEmpty,
  parseJsonObject,
  readStoredBool,
  readStoredWidth,
} from "./playbook-editor/editorHelpers.tsx";

const { Text } = Typography;

export function PlaybookEditorPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const id = searchParams.get("id")?.trim() || "";
  const queryClient = useQueryClient();
  const { user, hasPermission } = useAuth();
  const { t } = useI18n();
  const { mode } = useThemeMode();
  const { message, modal } = AntdApp.useApp();
  const { token } = theme.useToken();

  const canWrite = hasPermission("playbook:write");
  const activeTenantCode = user?.currentTenant?.code ?? "";
  const monacoTheme = getPlaycraftMonacoTheme(mode);
  const ai = getAiAccentTokens(mode);

  // 0: SOP, 1: Schema, 2: Test Suite, 3: Code (always synced with ?step=sop|schema|tests|code)
  const rawStep = searchParams.get("step");
  const stepParam = parseEnumParam(rawStep, STEP_KEYS);
  const step = stepParam ? STEP_KEYS.indexOf(stepParam) : 0;
  const reachedStepStorageKey = id ? `pc:playbook:${id}:reached-step` : null;

  const [reachedStep, setReachedStep] = useState<number>(() => {
    if (reachedStepStorageKey) {
      try {
        const stored = Number(
          window.localStorage.getItem(reachedStepStorageKey),
        );
        if (
          Number.isInteger(stored) &&
          stored >= 0 &&
          stored < STEP_KEYS.length
        ) {
          return Math.max(stored, step);
        }
      } catch {
        // Ignore storage errors
      }
    }
    return step;
  });

  const persistReachedStep = (nextReached: number) => {
    const clamped = Math.max(0, Math.min(STEP_KEYS.length - 1, nextReached));
    setReachedStep(clamped);
    if (reachedStepStorageKey) {
      try {
        window.localStorage.setItem(reachedStepStorageKey, String(clamped));
      } catch {
        // Ignore storage errors
      }
    }
  };

  /**
   * When the user modifies an upstream step, truncate downstream progress so
   * later steps return to pending and must be stepped through again.
   */
  const invalidateDownstreamFrom = (targetStep: number) => {
    setReachedStep((prev) => {
      if (prev <= targetStep) return prev;
      if (reachedStepStorageKey) {
        try {
          window.localStorage.setItem(
            reachedStepStorageKey,
            String(targetStep),
          );
        } catch {
          // Ignore storage errors
        }
      }
      return targetStep;
    });
  };

  const setStep = (nextStep: number, options?: { advance?: boolean }) => {
    const clamped = Math.max(0, Math.min(STEP_KEYS.length - 1, nextStep));
    if (!options?.advance && clamped > reachedStep) {
      return;
    }
    if (clamped > reachedStep) {
      persistReachedStep(clamped);
    }
    const key = STEP_KEYS[clamped] ?? "requirements";
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("step", key);
    setSearchParams(nextParams, { replace: true });
  };
  const [publishChangelog, setPublishChangelog] = useState("");
  const [sop, setSop] = useState(REQUIREMENTS_TEMPLATE);
  const [testCases, setTestCases] = useState<PlaybookTestCase[]>([]);
  const [code, setCode] = useState("");
  const [inputSchemaText, setInputSchemaText] = useState("{}");
  const [outputSchemaText, setOutputSchemaText] = useState("{}");
  const [diagram, setDiagram] = useState<PlaybookDiagram | null>(null);

  const [verificationResult, setVerificationResult] =
    useState<CodeVerificationResult | null>(null);
  const [verifiedCodeSnapshot, setVerifiedCodeSnapshot] = useState<
    string | null
  >(null);
  const [gateSteps, setGateSteps] = useState<AdmissionGateStep[] | null>(null);
  const [generating, setGenerating] = useState(false);
  const [designStageGenerating, setDesignStageGenerating] = useState(false);

  const [outlineOpen, setOutlineOpen] = useState(() =>
    readStoredBool(OUTLINE_OPEN_STORAGE_KEY, false),
  );
  const [aiSidebarOpen, setAiSidebarOpen] = useState(() =>
    readStoredBool(AI_SIDEBAR_OPEN_STORAGE_KEY, true),
  );
  const [outlineWidth, setOutlineWidth] = useState(() =>
    readStoredWidth(
      OUTLINE_WIDTH_STORAGE_KEY,
      DEFAULT_OUTLINE_WIDTH,
      MIN_OUTLINE_WIDTH,
      MAX_OUTLINE_WIDTH,
    ),
  );
  const [aiSidebarWidth, setAiSidebarWidth] = useState(() =>
    readStoredWidth(
      AI_WIDTH_STORAGE_KEY,
      DEFAULT_AI_WIDTH,
      MIN_AI_WIDTH,
      MAX_AI_WIDTH,
    ),
  );
  const [draggingPane, setDraggingPane] = useState<"outline" | "ai" | null>(
    null,
  );
  const [hoveredSplitter, setHoveredSplitter] = useState<
    "outline" | "ai" | null
  >(null);
  const sopWorkspaceRef = useRef<HTMLDivElement | null>(null);
  const codeWorkspaceRef = useRef<HTMLDivElement | null>(null);

  const startPaneResize = (
    pane: "outline" | "ai",
    e: React.MouseEvent<HTMLDivElement>,
  ) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = pane === "outline" ? outlineWidth : aiSidebarWidth;
    const activeContainer =
      step === 2 ? codeWorkspaceRef.current : sopWorkspaceRef.current;
    const containerWidth = activeContainer?.clientWidth ?? 1200;
    const otherWidth =
      pane === "outline"
        ? aiSidebarOpen
          ? aiSidebarWidth + 16
          : 0
        : step === 0 && outlineOpen
          ? outlineWidth + 16
          : 0;
    const maxByContainer = Math.max(
      pane === "outline" ? MIN_OUTLINE_WIDTH : MIN_AI_WIDTH,
      containerWidth - otherWidth - MIN_SOP_CENTER_WIDTH - 16,
    );
    const minW = pane === "outline" ? MIN_OUTLINE_WIDTH : MIN_AI_WIDTH;
    const maxW = Math.min(
      pane === "outline" ? MAX_OUTLINE_WIDTH : MAX_AI_WIDTH,
      maxByContainer,
    );

    let latestWidth = startWidth;
    setDraggingPane(pane);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startX;
      const rawNext =
        pane === "outline" ? startWidth + delta : startWidth - delta;
      latestWidth = Math.round(Math.min(maxW, Math.max(minW, rawNext)));
      if (pane === "outline") {
        setOutlineWidth(latestWidth);
      } else {
        setAiSidebarWidth(latestWidth);
      }
    };

    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setDraggingPane(null);
      try {
        window.localStorage.setItem(
          pane === "outline" ? OUTLINE_WIDTH_STORAGE_KEY : AI_WIDTH_STORAGE_KEY,
          String(latestWidth),
        );
      } catch {
        // ignore storage errors
      }
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  const updateOutlineOpen = (next: boolean) => {
    setOutlineOpen(next);
    try {
      window.localStorage.setItem(OUTLINE_OPEN_STORAGE_KEY, String(next));
    } catch {
      // ignore
    }
  };

  const updateAiSidebarOpen = (next: boolean) => {
    setAiSidebarOpen(next);
    try {
      window.localStorage.setItem(AI_SIDEBAR_OPEN_STORAGE_KEY, String(next));
    } catch {
      // ignore
    }
  };
  const [aiMessages, setAiMessages] = useState<SopAiMessage[]>([]);
  const [schemaAiMessages, setSchemaAiMessages] = useState<SopAiMessage[]>([]);
  const [schemaStreamingStatus, setSchemaStreamingStatus] =
    useState<PlaybookAiStreamStatus | null>(null);
  const schemaStreamAbortRef = useRef<AbortController | null>(null);
  const [aiChatModel, setAiChatModel] = useState<ModelRef | undefined>(
    undefined,
  );
  const [aiReferences, setAiReferences] = useState<SopAiReference[]>([]);
  const [floatingAction, setFloatingAction] =
    useState<FloatingSelectionAction | null>(null);
  const [pendingInsertRef, setPendingInsertRef] = useState<{
    ref: SopAiReference;
    seq: number;
  } | null>(null);
  const [sopCursorLine, setSopCursorLine] = useState(1);
  const [sopViewMode, setSopViewMode] = useState<SopViewMode>("edit");
  const [diffScrollTarget, setDiffScrollTarget] = useState<{
    line: number;
    seq: number;
  } | null>(null);
  const [pendingSopDiff, setPendingSopDiff] = useState<PendingSopDiff | null>(
    null,
  );
  const [codeAiMessages, setCodeAiMessages] = useState<SopAiMessage[]>([]);
  const [codeAiReferences, setCodeAiReferences] = useState<SopAiReference[]>(
    [],
  );
  const [codeFloatingAction, setCodeFloatingAction] =
    useState<CodeFloatingSelection | null>(null);
  const [codePendingInsertRef, setCodePendingInsertRef] = useState<{
    ref: SopAiReference;
    seq: number;
  } | null>(null);
  const [pendingCodeDiff, setPendingCodeDiff] = useState<PendingSopDiff | null>(
    null,
  );
  const sopEditorRef = useRef<MonacoCodeEditor | null>(null);
  const sopMonacoRef = useRef<Monaco | null>(null);
  const codeEditorRef = useRef<MonacoCodeEditor | null>(null);
  const codeMonacoRef = useRef<Monaco | null>(null);
  const previewScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollSyncSourceRef = useRef<"editor" | "preview" | null>(null);
  const scrollSyncTimerRef = useRef<number | null>(null);

  const lockScrollSync = (source: "editor" | "preview") => {
    scrollSyncSourceRef.current = source;
    if (scrollSyncTimerRef.current !== null) {
      window.clearTimeout(scrollSyncTimerRef.current);
    }
    scrollSyncTimerRef.current = window.setTimeout(() => {
      scrollSyncSourceRef.current = null;
      scrollSyncTimerRef.current = null;
    }, 60);
  };

  const handlePreviewScroll = (previewEl: HTMLDivElement) => {
    if (sopViewMode !== "split" || scrollSyncSourceRef.current === "editor") {
      return;
    }
    const editor = sopEditorRef.current;
    if (!editor) return;
    const maxPreview = previewEl.scrollHeight - previewEl.clientHeight;
    const maxEditor = editor.getScrollHeight() - editor.getLayoutInfo().height;
    if (maxPreview <= 0 || maxEditor <= 0) return;
    const ratio = Math.min(1, Math.max(0, previewEl.scrollTop / maxPreview));
    lockScrollSync("preview");
    editor.setScrollTop(ratio * maxEditor);
  };

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [connectorBindings, setConnectorBindings] = useState<
    PlaybookConnectorBinding[]
  >([]);
  const [playbookBindings, setPlaybookBindings] = useState<
    PlaybookDependencyBinding[]
  >([]);
  const [modelBindings, setModelBindings] = useState<PlaybookModelBinding[]>(
    [],
  );
  const [settingsForm] = Form.useForm<SettingsFormValues>();
  const [versionsOpen, setVersionsOpen] = useState(false);

  const [diffModal, setDiffModal] = useState<DiffModalState | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishForm] = Form.useForm<{ changelog?: string }>();

  const detailQuery = useQuery({
    queryKey: ["playbook-detail", id],
    queryFn: () => fetchPlaybookDetail(id ?? ""),
    enabled: Boolean(id),
  });

  useEffect(() => {
    if (!stepParam) {
      const fn = detailQuery.data;
      if (!fn && id) return;
      let resumeIdx = 0;
      if (reachedStepStorageKey) {
        try {
          const raw = window.localStorage.getItem(reachedStepStorageKey);
          const stored = raw === null ? Number.NaN : Number(raw);
          if (
            Number.isInteger(stored) &&
            stored >= 0 &&
            stored < STEP_KEYS.length
          ) {
            resumeIdx = stored;
          }
        } catch {
          // Ignore storage errors
        }
      }
      setReachedStep(resumeIdx);
      const nextParams = new URLSearchParams(searchParams);
      nextParams.set("step", STEP_KEYS[resumeIdx] ?? "requirements");
      setSearchParams(nextParams, { replace: true });
      return;
    }
    // Keep reachedStep at least as far as a valid URL step when landing directly
    const urlIdx = STEP_KEYS.indexOf(stepParam);
    if (urlIdx > reachedStep) {
      setReachedStep(urlIdx);
      if (reachedStepStorageKey) {
        try {
          window.localStorage.setItem(reachedStepStorageKey, String(urlIdx));
        } catch {
          // Ignore storage errors
        }
      }
    }
  }, [
    stepParam,
    searchParams,
    setSearchParams,
    reachedStepStorageKey,
    id,
    detailQuery.data,
    reachedStep,
  ]);

  const aiModelStorageKey = id ? `pc:playbook:${id}:ai-model` : null;

  const handleAiChatModelChange = (
    next: ModelRef | undefined,
    source: "user" | "auto" = "user",
  ) => {
    // Ignore auto-fallback before the playbook draft has finished hydrating,
    // so the first model in the dropdown never overwrites the remembered choice.
    if (source === "auto" && id && hydratedPlaybookIdRef.current !== id) {
      return;
    }
    setAiChatModel(next);
    if (source === "auto") return;
    saveLastUsedAiModel(activeTenantCode, next);
    if (!aiModelStorageKey) return;
    try {
      if (next) {
        window.localStorage.setItem(aiModelStorageKey, JSON.stringify(next));
      } else {
        window.localStorage.removeItem(aiModelStorageKey);
      }
    } catch {
      // Ignore storage errors
    }
  };

  const hydratedPlaybookIdRef = useRef<string | null>(null);

  useEffect(() => {
    const fn = detailQuery.data;
    if (!fn) return;
    if (hydratedPlaybookIdRef.current === fn.id) return;
    hydratedPlaybookIdRef.current = fn.id;
    setSop(fn.requirements || REQUIREMENTS_TEMPLATE);
    setTestCases(fn.test.cases);
    setConnectorBindings(fn.design.dependencies?.connectors ?? []);
    setPlaybookBindings(fn.design.dependencies?.playbooks ?? []);
    setModelBindings(fn.design.dependencies?.models ?? []);
    setCode(fn.develop.code);
    setInputSchemaText(JSON.stringify(fn.design.inputSchema, null, 2));
    setOutputSchemaText(JSON.stringify(fn.design.outputSchema, null, 2));
    setDiagram(fn.design.diagram ?? null);
    setVerificationResult(
      fn.test.report
        ? testReportToCodeVerificationResult(fn.test.report, fn.test.cases)
        : null,
    );
    setVerifiedCodeSnapshot(fn.test.report ? fn.develop.code : null);
    setGateSteps(null);
    setPendingSopDiff(null);
    setAiReferences([]);
    setFloatingAction(null);
    setPendingCodeDiff(null);
    setCodeAiReferences([]);
    setCodeFloatingAction(null);
    let savedModel: ModelRef | undefined;
    if (aiModelStorageKey) {
      try {
        const raw = window.localStorage.getItem(aiModelStorageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<ModelRef>;
          if (parsed.providerId && parsed.modelId) {
            savedModel = {
              providerId: parsed.providerId,
              modelId: parsed.modelId,
            };
          }
        }
      } catch {
        // Ignore storage errors
      }
    }
    const lastUsedModel = loadLastUsedAiModel(activeTenantCode);
    setAiChatModel(lastUsedModel ?? savedModel ?? undefined);
    setSopCursorLine(1);
  }, [detailQuery.data, aiModelStorageKey, activeTenantCode]);

  useEffect(() => {
    if (!id) {
      setAiMessages([]);
      setSchemaAiMessages([]);
      setCodeAiMessages([]);
      return;
    }
    let cancelled = false;
    void Promise.all([
      fetchPlaybookAiMessages(id, "requirements").catch(() => []),
      fetchPlaybookAiMessages(id, "design").catch(() => []),
      fetchPlaybookAiMessages(id, "develop").catch(() => []),
    ]).then(([sopItems, schemaItems, codeItems]) => {
      if (cancelled) return;
      const toSopMsg = (m: {
        id: string;
        role: string;
        content: string;
        metadata?: SopAiMessage["metadata"];
      }): SopAiMessage => ({
        id: m.id,
        role: m.role === "user" ? "user" : "assistant",
        content: m.content,
        metadata: m.metadata,
      });
      setAiMessages(sopItems.map(toSopMsg));
      setSchemaAiMessages(schemaItems.map(toSopMsg));
      setCodeAiMessages(codeItems.map(toSopMsg));
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const syncDetail = (updated: PlaybookDetail) => {
    queryClient.setQueryData(["playbook-detail", updated.id], updated);
    setSop(updated.requirements || REQUIREMENTS_TEMPLATE);
    setTestCases(updated.test.cases);
    setCode(updated.develop.code);
    setInputSchemaText(JSON.stringify(updated.design.inputSchema, null, 2));
    setOutputSchemaText(JSON.stringify(updated.design.outputSchema, null, 2));
    setDiagram(updated.design.diagram ?? null);
    setConnectorBindings(updated.design.dependencies?.connectors ?? []);
    setPlaybookBindings(updated.design.dependencies?.playbooks ?? []);
    setModelBindings(updated.design.dependencies?.models ?? []);
  };

  const hasUnsavedChanges = useMemo(() => {
    const fn = detailQuery.data;
    if (!fn) return false;
    if (sop !== (fn.requirements || REQUIREMENTS_TEMPLATE)) return true;
    if (code !== fn.develop.code) return true;
    if (inputSchemaText !== JSON.stringify(fn.design.inputSchema, null, 2)) {
      return true;
    }
    if (outputSchemaText !== JSON.stringify(fn.design.outputSchema, null, 2)) {
      return true;
    }
    if (JSON.stringify(testCases) !== JSON.stringify(fn.test.cases))
      return true;
    if (
      JSON.stringify(connectorBindings) !==
      JSON.stringify(fn.design.dependencies?.connectors ?? [])
    ) {
      return true;
    }
    if (
      JSON.stringify(playbookBindings) !==
      JSON.stringify(fn.design.dependencies?.playbooks ?? [])
    ) {
      return true;
    }
    if (
      JSON.stringify(modelBindings) !==
      JSON.stringify(fn.design.dependencies?.models ?? [])
    ) {
      return true;
    }
    if (
      JSON.stringify(diagram ?? null) !==
      JSON.stringify(fn.design.diagram ?? null)
    ) {
      return true;
    }
    return false;
  }, [
    detailQuery.data,
    sop,
    code,
    inputSchemaText,
    outputSchemaText,
    diagram,
    testCases,
    connectorBindings,
    playbookBindings,
    modelBindings,
  ]);

  const resolveCurrentSchemas = (): {
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
  } | null => {
    const inputSchema = parseJsonObject(inputSchemaText);
    if (!inputSchema) {
      message.error(t("playbooks.msg.invalidInputSchema"));
      setStep(1);
      return null;
    }
    const outputSchema = parseJsonObject(outputSchemaText);
    if (!outputSchema) {
      message.error(t("playbooks.msg.invalidOutputSchema"));
      setStep(1);
      return null;
    }
    return { inputSchema, outputSchema };
  };

  const saveDraftMutation = useMutation({
    mutationFn: async (opts?: { silent?: boolean }) => {
      if (!id) throw new Error("Missing playbook id");
      const inputSchema = parseJsonObject(inputSchemaText);
      const outputSchema = parseJsonObject(outputSchemaText);
      if (!inputSchema || !outputSchema) {
        if (!opts?.silent) {
          if (!inputSchema)
            message.error(t("playbooks.msg.invalidInputSchema"));
          else message.error(t("playbooks.msg.invalidOutputSchema"));
          setStep(1);
        }
        throw new Error("__INVALID_SCHEMA__");
      }
      const updated = await updatePlaybookDraft(id, {
        requirements: sop,
        design: {
          inputSchema,
          outputSchema,
          diagram,
          dependencies: {
            connectors: connectorBindings,
            playbooks: playbookBindings,
            models: modelBindings,
          },
        },
        develop: { code },
        testCases,
      });
      return { updated, silent: Boolean(opts?.silent) };
    },
    onSuccess({ updated, silent }) {
      // Update baseline cache without resetting active editors/diffs
      queryClient.setQueryData(["playbook-detail", updated.id], updated);
      void queryClient.invalidateQueries({ queryKey: ["playbooks-list"] });
      if (!silent) {
        message.success(t("playbooks.msg.draftSaved"));
      }
    },
    onError(error) {
      if (error instanceof Error && error.message === "__INVALID_SCHEMA__") {
        return;
      }
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.msg.saveFailed"),
      );
    },
  });

  const autoSaveTimerRef = useRef<number | null>(null);
  const publishedRedirectingRef = useRef(false);

  const cancelPendingAutoSave = () => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
  };

  // Debounced auto-save whenever editable draft content changes
  useEffect(() => {
    if (!canWrite || !id || !detailQuery.data || !hasUnsavedChanges) return;
    if (saveDraftMutation.isPending || publishedRedirectingRef.current) return;
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      if (publishedRedirectingRef.current) return;
      saveDraftMutation.mutate({ silent: true });
    }, 1000);
    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [
    canWrite,
    id,
    detailQuery.data,
    hasUnsavedChanges,
    saveDraftMutation.isPending,
    saveDraftMutation.mutate,
  ]);

  const saveSettingsMutation = useMutation({
    mutationFn: (values: SettingsFormValues) =>
      updatePlaybookDraft(id ?? "", {
        name: values.name,
        description: values.description ?? "",
      }),
    onSuccess(updated) {
      syncDetail(updated);
      setSettingsOpen(false);
      message.success(t("playbooks.msg.draftSaved"));
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.msg.saveFailed"),
      );
    },
  });

  const isDefaultOrEmptySop =
    !sop.trim() || sop.trim() === REQUIREMENTS_TEMPLATE.trim();
  const isRefiningSop = Boolean(pendingSopDiff) || !isDefaultOrEmptySop;

  const pendingHunkCount = useMemo(() => {
    if (!pendingSopDiff) return 0;
    return computeLineDiff(
      pendingSopDiff.original,
      pendingSopDiff.modified,
    ).filter((seg) => seg.type === "hunk").length;
  }, [pendingSopDiff]);

  const handleAcceptSopHunk = (hunk: DiffHunk) => {
    if (!pendingSopDiff) return;
    const nextOriginal = acceptDiffHunk(pendingSopDiff.original, hunk);
    setSop(nextOriginal);
    invalidateDownstreamFrom(0);

    const remaining = computeLineDiff(
      nextOriginal,
      pendingSopDiff.modified,
    ).filter((seg) => seg.type === "hunk").length;
    if (remaining === 0) {
      setPendingSopDiff(null);
      message.success(t("playbooks.sop.diffApplied"));
      return;
    }
    setPendingSopDiff({
      original: nextOriginal,
      modified: pendingSopDiff.modified,
    });
  };

  const handleRejectSopHunk = (hunk: DiffHunk) => {
    if (!pendingSopDiff) return;
    const nextModified = rejectDiffHunk(pendingSopDiff.modified, hunk);
    const remaining = computeLineDiff(
      pendingSopDiff.original,
      nextModified,
    ).filter((seg) => seg.type === "hunk").length;
    if (remaining === 0) {
      setPendingSopDiff(null);
      return;
    }
    setPendingSopDiff({
      original: pendingSopDiff.original,
      modified: nextModified,
    });
  };

  const sopOutlineSource = pendingSopDiff ? pendingSopDiff.original : sop;
  const sopHeadings = useMemo(
    () => extractMarkdownOutline(sopOutlineSource),
    [sopOutlineSource],
  );
  const activeHeadingId = useMemo(
    () => findActiveHeadingId(sopHeadings, sopCursorLine),
    [sopHeadings, sopCursorLine],
  );

  const handleSelectHeading = (heading: MarkdownHeading) => {
    setSopCursorLine(heading.line);
    if (
      pendingSopDiff ||
      sopViewMode === "preview" ||
      sopViewMode === "split"
    ) {
      setDiffScrollTarget((prev) => ({
        line: heading.line,
        seq: (prev?.seq ?? 0) + 1,
      }));
    }
    if (!pendingSopDiff && sopViewMode !== "preview") {
      const editor = sopEditorRef.current;
      if (editor) {
        editor.revealLineInCenter(heading.line);
        editor.setPosition({ lineNumber: heading.line, column: 1 });
        editor.focus();
      }
    }
  };

  const clearAllReferenceDecorations = (refs: SopAiReference[]) => {
    const model = sopEditorRef.current?.getModel();
    if (!model || refs.length === 0) return;
    model.deltaDecorations(
      refs.map((r) => r.decorationId),
      [],
    );
  };

  const handleAddSelectionToChat = () => {
    if (!floatingAction) return;
    const editor = sopEditorRef.current;
    const monaco = sopMonacoRef.current;
    const model = editor?.getModel();
    if (!editor || !monaco || !model) return;

    const range = new monaco.Range(
      floatingAction.startLine,
      floatingAction.startColumn,
      floatingAction.endLine,
      floatingAction.endColumn,
    );
    const liveText = model.getValueInRange(range);
    if (!liveText.trim()) {
      setFloatingAction(null);
      return;
    }

    const [decorationId] = model.deltaDecorations(
      [],
      [
        {
          range,
          options: {
            stickiness:
              monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
          },
        },
      ],
    );
    if (!decorationId) return;

    const newRef: SopAiReference = {
      id: `ref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      decorationId,
      startLine: floatingAction.startLine,
      startColumn: floatingAction.startColumn,
      endLine: floatingAction.endLine,
      endColumn: floatingAction.endColumn,
      text: liveText,
      stale: false,
    };

    setAiReferences((prev) => [...prev, newRef]);
    setFloatingAction(null);
    updateAiSidebarOpen(true);
    setPendingInsertRef((prev) => ({
      ref: newRef,
      seq: (prev?.seq ?? 0) + 1,
    }));
  };

  const handleRemoveReference = (refId: string) => {
    setAiReferences((prev) => {
      const target = prev.find((r) => r.id === refId);
      if (target) {
        const model = sopEditorRef.current?.getModel();
        model?.deltaDecorations([target.decorationId], []);
      }
      return prev.filter((r) => r.id !== refId);
    });
  };

  const handleFocusReference = (ref: SopAiReference) => {
    if (ref.stale) {
      message.info(t("playbooks.sop.refStaleTip"));
      return;
    }
    if (pendingSopDiff) {
      setDiffScrollTarget((prev) => ({
        line: ref.startLine,
        seq: (prev?.seq ?? 0) + 1,
      }));
      return;
    }
    const editor = sopEditorRef.current;
    const monaco = sopMonacoRef.current;
    const model = editor?.getModel();
    if (!editor || !monaco || !model) return;

    const liveRange =
      model.getDecorationRange(ref.decorationId) ??
      new monaco.Range(
        ref.startLine,
        ref.startColumn,
        ref.endLine,
        ref.endColumn,
      );
    if (liveRange.isEmpty()) {
      message.info(t("playbooks.sop.refStaleTip"));
      return;
    }
    editor.revealRangeInCenter(liveRange);
    editor.setSelection(liveRange);
    editor.focus();
  };

  const [sopStreamingStatus, setSopStreamingStatus] =
    useState<PlaybookAiStreamStatus | null>(null);
  const [codeStreamingStatus, setCodeStreamingStatus] =
    useState<PlaybookAiStreamStatus | null>(null);
  const sopStreamAbortRef = useRef<AbortController | null>(null);
  const codeStreamAbortRef = useRef<AbortController | null>(null);

  const draftSopMutation = useMutation({
    mutationFn: async (payload: {
      intent: string;
      activeRefs: SopAiReference[];
      mentions?: PlaybookAiMention[];
    }) => {
      if (!id) throw new Error("Missing playbook id");
      sopStreamAbortRef.current?.abort();
      const controller = new AbortController();
      sopStreamAbortRef.current = controller;

      const baseSop = pendingSopDiff ? pendingSopDiff.modified : sop;
      const originalSop = pendingSopDiff ? pendingSopDiff.original : sop;
      const primaryRef = !pendingSopDiff ? payload.activeRefs[0] : undefined;
      const assistantMsgId = `ai-${Date.now()}`;
      let accumulated = "";
      let appliedDoc: { content: string; summary: string } | null = null;

      setSopStreamingStatus("thinking");
      try {
        const done = await streamRequirementsWithAiRemote(
          id,
          {
            requirements: baseSop,
            instruction: payload.intent,
            ...(payload.mentions ? { mentions: payload.mentions } : {}),
            model: aiChatModel,
            ...(primaryRef
              ? {
                  selectedText: primaryRef.text,
                  startLine: primaryRef.startLine,
                  endLine: primaryRef.endLine,
                }
              : {}),
          },
          {
            onStatus: (status) => setSopStreamingStatus(status),
            onCompacted: () => message.info(t("playbooks.ai.compacted")),
            onDelta: (delta) => {
              accumulated += delta;
              setAiMessages((prev) => {
                const idx = prev.findIndex((m) => m.id === assistantMsgId);
                if (idx === -1) {
                  return [
                    ...prev,
                    {
                      id: assistantMsgId,
                      role: "assistant",
                      content: accumulated,
                    },
                  ];
                }
                const next = [...prev];
                next[idx] = {
                  id: assistantMsgId,
                  role: "assistant",
                  content: accumulated,
                };
                return next;
              });
            },
            onDocument: (doc) => {
              appliedDoc = doc;
              if (!isRefiningSop) {
                setSop(doc.content);
                invalidateDownstreamFrom(0);
                message.success(t("playbooks.sop.aiDraftSuccess"));
              } else {
                setPendingSopDiff({
                  original: originalSop,
                  modified: doc.content,
                });
                message.success(t("playbooks.sop.diffGenerated"));
              }
            },
          },
          controller.signal,
        );

        if (!accumulated.trim() && (done.replyText || appliedDoc)) {
          const fallbackText =
            done.replyText ||
            (appliedDoc as { summary?: string } | null)?.summary ||
            t("playbooks.sop.aiReplyDraft");
          setAiMessages((prev) => [
            ...prev,
            {
              id: assistantMsgId,
              role: "assistant",
              content: fallbackText,
              metadata: done.metadata,
            },
          ]);
        } else if (done.metadata) {
          setAiMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, metadata: done.metadata } : m,
            ),
          );
        }
        return done;
      } catch (err) {
        if (controller.signal.aborted) {
          return null;
        }
        throw err;
      } finally {
        if (sopStreamAbortRef.current === controller) {
          sopStreamAbortRef.current = null;
        }
        setSopStreamingStatus(null);
      }
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.ai.generateFailed"),
      );
    },
  });

  const handleSendAiPrompt = (
    prompt: string,
    usedRefIds: string[],
    mentions?: PlaybookAiMention[],
  ) => {
    const model = sopEditorRef.current?.getModel();
    const usedSet = new Set(usedRefIds);
    const activeRefs: SopAiReference[] = [];
    for (const ref of aiReferences) {
      if (ref.stale || !usedSet.has(ref.id)) continue;
      if (model) {
        const liveRange = model.getDecorationRange(ref.decorationId);
        if (!liveRange || liveRange.isEmpty()) continue;
        const liveText = model.getValueInRange(liveRange);
        if (!liveText.trim()) continue;
        activeRefs.push({
          ...ref,
          startLine: liveRange.startLineNumber,
          startColumn: liveRange.startColumn,
          endLine: liveRange.endLineNumber,
          endColumn: liveRange.endColumn,
          text: liveText,
          stale: false,
        });
      } else {
        activeRefs.push(ref);
      }
    }

    clearAllReferenceDecorations(aiReferences);
    setAiReferences([]);
    setFloatingAction(null);

    const cleanPromptForAi = prompt.replace(/\[\[ref:([^\]]+)\]\]/g, "$1");

    setAiMessages((prev) => [
      ...prev,
      {
        id: `user-${Date.now()}`,
        role: "user",
        content: prompt,
      },
    ]);
    draftSopMutation.mutate({ intent: cleanPromptForAi, activeRefs, mentions });
  };

  const schemaChatMutation = useMutation({
    mutationFn: async (payload: {
      instruction: string;
      mentions?: PlaybookAiMention[];
    }) => {
      const { instruction, mentions } = payload;
      if (!id) throw new Error("Missing playbook id");
      schemaStreamAbortRef.current?.abort();
      const controller = new AbortController();
      schemaStreamAbortRef.current = controller;

      const assistantMsgId = `schema-ai-${Date.now()}`;
      let accumulated = "";
      setSchemaStreamingStatus("thinking");
      try {
        const done = await streamDesignWithAiRemote(
          id,
          {
            requirements: sop,
            inputSchema: parseJsonObject(inputSchemaText) ?? {},
            outputSchema: parseJsonObject(outputSchemaText) ?? {},
            instruction,
            ...(mentions ? { mentions } : {}),
            model: aiChatModel,
          },
          {
            onStatus: (status) => setSchemaStreamingStatus(status),
            onCompacted: () => message.info(t("playbooks.ai.compacted")),
            onDelta: (delta) => {
              accumulated += delta;
              setSchemaAiMessages((prev) => {
                const idx = prev.findIndex((m) => m.id === assistantMsgId);
                if (idx === -1) {
                  return [
                    ...prev,
                    {
                      id: assistantMsgId,
                      role: "assistant",
                      content: accumulated,
                    },
                  ];
                }
                const next = [...prev];
                next[idx] = {
                  id: assistantMsgId,
                  role: "assistant",
                  content: accumulated,
                };
                return next;
              });
            },
            onDocument: (doc) => {
              try {
                const parsed = JSON.parse(doc.content) as {
                  inputSchema?: Record<string, unknown>;
                  outputSchema?: Record<string, unknown>;
                  connectors?: PlaybookConnectorBinding[];
                  playbooks?: PlaybookDependencyBinding[];
                  models?: PlaybookModelBinding[];
                  testCases?: PlaybookTestCase[];
                  diagram?: PlaybookDiagram | null;
                };
                if (parsed.inputSchema) {
                  setInputSchemaText(
                    JSON.stringify(parsed.inputSchema, null, 2),
                  );
                }
                if (parsed.outputSchema) {
                  setOutputSchemaText(
                    JSON.stringify(parsed.outputSchema, null, 2),
                  );
                }
                if (parsed.connectors) {
                  setConnectorBindings(parsed.connectors);
                }
                if (parsed.playbooks) {
                  setPlaybookBindings(parsed.playbooks);
                }
                if (parsed.models) {
                  setModelBindings(parsed.models);
                }
                if (parsed.testCases) {
                  setTestCases(parsed.testCases);
                }
                if (parsed.diagram) {
                  setDiagram(parsed.diagram);
                }
                invalidateDownstreamFrom(1);
                message.success(doc.summary || t("playbooks.ai.specUpdated"));
              } catch {
                // Ignore malformed payload
              }
            },
          },
          controller.signal,
        );
        if (!accumulated.trim() && done.replyText) {
          setSchemaAiMessages((prev) => [
            ...prev,
            {
              id: assistantMsgId,
              role: "assistant",
              content: done.replyText,
              metadata: done.metadata,
            },
          ]);
        } else if (done.metadata) {
          setSchemaAiMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, metadata: done.metadata } : m,
            ),
          );
        }
        return done;
      } catch (err) {
        if (controller.signal.aborted) return null;
        throw err;
      } finally {
        if (schemaStreamAbortRef.current === controller) {
          schemaStreamAbortRef.current = null;
        }
        setSchemaStreamingStatus(null);
      }
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.ai.generateFailed"),
      );
    },
  });

  const handleSendSchemaAiPrompt = (
    prompt: string,
    _usedRefIds: string[],
    mentions?: PlaybookAiMention[],
  ) => {
    setSchemaAiMessages((prev) => [
      ...prev,
      { id: `schema-user-${Date.now()}`, role: "user", content: prompt },
    ]);
    schemaChatMutation.mutate({ instruction: prompt, mentions });
  };

  const aiGenerateDiagramMutation = useMutation({
    mutationFn: async () => {
      if (!id) throw new Error("Missing playbook id");
      return generateDiagramWithAiRemote(id, sop, aiChatModel);
    },
    onSuccess(result) {
      setDiagram(result.diagram);
      invalidateDownstreamFrom(1);
      message.success("流程图已生成");
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.ai.generateFailed"),
      );
    },
  });

  const aiGenerateDesignMutation = useMutation({
    mutationFn: async () => {
      if (!id) throw new Error("Missing playbook id");
      return generateDesignWithAiRemote(id, sop, aiChatModel);
    },
    onSuccess(result) {
      setInputSchemaText(JSON.stringify(result.inputSchema, null, 2));
      setOutputSchemaText(JSON.stringify(result.outputSchema, null, 2));
      setTestCases(result.testCases);
      if (result.diagram) {
        setDiagram(result.diagram);
      }
      invalidateDownstreamFrom(1);
      message.success("设计已生成");
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.ai.generateFailed"),
      );
    },
    onSettled() {
      setDesignStageGenerating(false);
    },
  });

  const aiExtractSchemasMutation = useMutation({
    mutationFn: async (target: "input" | "output" | "both") => {
      if (!id) throw new Error("Missing playbook id");
      const extracted = await extractSchemasFromRequirementsWithAiRemote(
        id,
        sop,
        aiChatModel,
      );
      return { target, extracted };
    },
    onSuccess({ target, extracted }) {
      if (target === "input" || target === "both") {
        setInputSchemaText(JSON.stringify(extracted.inputSchema, null, 2));
      }
      if (target === "output" || target === "both") {
        setOutputSchemaText(JSON.stringify(extracted.outputSchema, null, 2));
      }
      invalidateDownstreamFrom(1);

      message.success(t("playbooks.schema.aiExtracted"));
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.ai.generateFailed"),
      );
    },
  });

  const aiTestsMutation = useMutation({
    mutationFn: async (opts?: {
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      replace?: boolean;
    }) => {
      if (!id) throw new Error("Missing playbook id");
      const schemas =
        opts?.inputSchema && opts?.outputSchema
          ? { inputSchema: opts.inputSchema, outputSchema: opts.outputSchema }
          : resolveCurrentSchemas();
      if (!schemas) throw new Error("__INVALID_SCHEMA__");
      const res = await generateTestCasesWithAiRemote(id, {
        requirements: sop,
        inputSchema: schemas.inputSchema,
        outputSchema: schemas.outputSchema,
        model: aiChatModel,
      });
      return { generated: res.testCases, replace: Boolean(opts?.replace) };
    },
    onSuccess({ generated, replace }) {
      setTestCases((prev) => (replace ? generated : [...prev, ...generated]));
      invalidateDownstreamFrom(1);

      message.success(
        t("playbooks.tests.aiGenerated", { count: generated.length }),
      );
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.ai.generateFailed"),
      );
    },
  });

  const [runningCaseId, setRunningCaseId] = useState<string | null>(null);

  const verifyMutation = useMutation({
    mutationFn: async () => {
      if (!id) throw new Error("Missing playbook id");
      const schemas = resolveCurrentSchemas();
      if (!schemas) throw new Error("__INVALID_SCHEMA__");
      const snapshot = code;
      const { result } = await testPlaybookDraftRemote(id, {
        code: snapshot,
        inputSchema: schemas.inputSchema,
        outputSchema: schemas.outputSchema,
        testCases,
      });
      const latest = await fetchPlaybookDetail(id);
      return { result, snapshot, latest };
    },
    onSuccess({ result, snapshot, latest }) {
      queryClient.setQueryData(["playbook-detail", latest.id], latest);
      setVerificationResult(result);
      setVerifiedCodeSnapshot(snapshot);
      if (result.ok) {
        message.success(t("playbooks.verify.msgPassed"));
      } else {
        message.error(t("playbooks.verify.msgFailed"));
      }
    },
    onError(error) {
      if (error instanceof Error && error.message === "__INVALID_SCHEMA__") {
        return;
      }
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.verify.msgFailed"),
      );
    },
  });

  const verifySingleCaseMutation = useMutation({
    mutationFn: async ({
      caseId,
      overrideCases,
    }: {
      caseId: string;
      overrideCases?: PlaybookTestCase[];
    }) => {
      if (!id) throw new Error("Missing playbook id");
      const schemas = resolveCurrentSchemas();
      if (!schemas) throw new Error("__INVALID_SCHEMA__");
      setRunningCaseId(caseId);
      const snapshot = code;
      const { result } = await testPlaybookDraftRemote(id, {
        code: snapshot,
        inputSchema: schemas.inputSchema,
        outputSchema: schemas.outputSchema,
        testCases: overrideCases ?? testCases,
        caseId,
      });
      const latest = await fetchPlaybookDetail(id);
      return { result, snapshot, latest, caseId };
    },
    onSuccess({ result, snapshot, latest, caseId }) {
      queryClient.setQueryData(["playbook-detail", latest.id], latest);
      setVerificationResult(result);
      setVerifiedCodeSnapshot(snapshot);
      const ranItem = result.testResults.find((r) => r.id === caseId);
      if (!result.staticCheck.ok || (ranItem && !ranItem.passed)) {
        message.error(t("playbooks.verify.msgFailed"));
      } else if (result.ok) {
        message.success(t("playbooks.verify.msgPassed"));
      }
    },
    onError(error) {
      if (error instanceof Error && error.message === "__INVALID_SCHEMA__") {
        return;
      }
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.verify.msgFailed"),
      );
    },
    onSettled() {
      setRunningCaseId(null);
    },
  });

  const confirmStageMutation = useMutation({
    mutationFn: async (stage: Exclude<PlaybookGateStage, "test">) => {
      if (!id) throw new Error("Missing playbook id");
      cancelPendingAutoSave();
      const schemas = resolveCurrentSchemas();
      if (!schemas) throw new Error("__INVALID_SCHEMA__");
      return confirmPlaybookStage(id, stage, {
        requirements: sop,
        design: {
          inputSchema: schemas.inputSchema,
          outputSchema: schemas.outputSchema,
          diagram,
          dependencies: {
            connectors: connectorBindings,
            playbooks: playbookBindings,
            models: modelBindings,
          },
        },
        develop: { code },
      });
    },
    onSuccess(updated) {
      queryClient.setQueryData(["playbook-detail", updated.id], updated);
      void queryClient.invalidateQueries({ queryKey: ["playbooks-list"] });
    },
    onError(error) {
      if (error instanceof Error && error.message === "__INVALID_SCHEMA__") {
        return;
      }
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.msg.saveFailed"),
      );
    },
  });

  const publishMutation = useMutation({
    mutationFn: async (changelog?: string) => {
      if (!id) throw new Error("Missing playbook id");
      cancelPendingAutoSave();
      return publishPlaybook(id, { changelog });
    },
    onSuccess(updated) {
      publishedRedirectingRef.current = true;
      cancelPendingAutoSave();
      syncDetail(updated);
      setPublishOpen(false);
      setPublishChangelog("");
      publishForm.resetFields();
      setVerificationResult(null);
      message.success(
        t("playbooks.msg.publishSuccess", {
          version: updated.activeVersion ?? 1,
        }),
      );
      void queryClient.invalidateQueries({ queryKey: ["playbooks-list"] });
      navigate(
        withTenantQuery(
          `/workspace/playbooks/detail?id=${encodeURIComponent(updated.id)}`,
          activeTenantCode,
        ),
        { replace: true },
      );
    },
    onError(error) {
      if (error instanceof Error && error.message === "__INVALID_SCHEMA__") {
        return;
      }
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.msg.publishFailed"),
      );
    },
  });

  const rollbackMutation = useMutation({
    mutationFn: (versionId: string) =>
      rollbackPlaybookVersion(id ?? "", versionId),
    onSuccess(updated) {
      syncDetail(updated);
      message.success(
        t("playbooks.msg.rollbackSuccess", {
          version: updated.activeVersion ?? 1,
        }),
      );
    },
  });

  const restoreDraftMutation = useMutation({
    mutationFn: (versionId: string) =>
      restoreVersionToDraft(id ?? "", versionId),
    onSuccess(updated) {
      syncDetail(updated);
      setVersionsOpen(false);
      setStep(0);
      message.success(t("playbooks.msg.restoreSuccess"));
    },
  });

  const resetDraftMutation = useMutation({
    mutationFn: (versionId: string) =>
      restoreVersionToDraft(id ?? "", versionId),
    onSuccess(updated) {
      syncDetail(updated);
      setPendingSopDiff(null);
      setPendingCodeDiff(null);
      setVerificationResult(null);
      setVerifiedCodeSnapshot(null);
      setGateSteps(null);
      void queryClient.invalidateQueries({ queryKey: ["playbooks-list"] });
      message.success(
        t("playbooks.msg.resetSuccess", {
          version: updated.activeVersion ?? 1,
        }),
      );
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.msg.saveFailed"),
      );
    },
  });

  const handleGenerateWithGate = async (snapshot?: {
    sop: string;
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
    testCases: PlaybookTestCase[];
  }) => {
    if (!id) return;
    const effectiveSop = snapshot?.sop ?? sop;
    if (!effectiveSop.trim()) {
      message.warning(t("playbooks.sop.requiredForGenerate"));
      setStep(0);
      return;
    }
    const schemas = snapshot
      ? {
          inputSchema: snapshot.inputSchema,
          outputSchema: snapshot.outputSchema,
        }
      : resolveCurrentSchemas();
    if (!schemas) return;
    const effectiveTests = snapshot?.testCases ?? testCases;
    setStep(2);
    setPendingCodeDiff(null);
    setVerificationResult(null);
    setGenerating(true);
    updateAiSidebarOpen(true);
    // Reset develop/test indicators immediately so stale v1 checkmarks never linger during regeneration.
    queryClient.setQueryData<PlaybookDetail>(
      ["playbook-detail", id],
      (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          stages: {
            ...prev.stages,
            develop: createEmptyStageGate("pending"),
            test: createEmptyStageGate("pending"),
          },
        };
      },
    );

    const genMsgId = `code-gen-${Date.now()}`;
    let genLogText = "";
    setCodeStreamingStatus("thinking");
    try {
      const updated = await runAdmissionGenerationRemote(
        id,
        {
          requirements: effectiveSop,
          inputSchema: schemas.inputSchema,
          outputSchema: schemas.outputSchema,
          testCases: effectiveTests,
          model: aiChatModel,
        },
        (steps) => setGateSteps(steps),
        (delta) => {
          genLogText += delta;
          setCodeStreamingStatus("replying");
          setCodeAiMessages((prev) => {
            const idx = prev.findIndex((m) => m.id === genMsgId);
            if (idx === -1) {
              return [
                ...prev,
                { id: genMsgId, role: "assistant", content: genLogText },
              ];
            }
            const next = [...prev];
            next[idx] = {
              id: genMsgId,
              role: "assistant",
              content: genLogText,
            };
            return next;
          });
        },
      );
      syncDetail(updated);
      message.success(t("playbooks.gate.passedToast"));
    } catch (error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.ai.generateFailed"),
      );
    } finally {
      setCodeStreamingStatus(null);
      setGenerating(false);
    }
  };

  const pendingCodeHunkCount = useMemo(() => {
    if (!pendingCodeDiff) return 0;
    return computeLineDiff(
      pendingCodeDiff.original,
      pendingCodeDiff.modified,
    ).filter((seg) => seg.type === "hunk").length;
  }, [pendingCodeDiff]);

  const handleAcceptCodeHunk = (hunk: DiffHunk) => {
    if (!pendingCodeDiff) return;
    const nextOriginal = acceptDiffHunk(pendingCodeDiff.original, hunk);
    setCode(nextOriginal);

    const remaining = computeLineDiff(
      nextOriginal,
      pendingCodeDiff.modified,
    ).filter((seg) => seg.type === "hunk");
    if (remaining.length === 0) {
      setPendingCodeDiff(null);
      message.success(t("playbooks.code.diffApplied"));
    } else {
      setPendingCodeDiff({
        original: nextOriginal,
        modified: pendingCodeDiff.modified,
      });
    }
  };

  const handleRejectCodeHunk = (hunk: DiffHunk) => {
    if (!pendingCodeDiff) return;
    const nextModified = rejectDiffHunk(pendingCodeDiff.modified, hunk);
    const remaining = computeLineDiff(
      pendingCodeDiff.original,
      nextModified,
    ).filter((seg) => seg.type === "hunk");
    if (remaining.length === 0) {
      setPendingCodeDiff(null);
    } else {
      setPendingCodeDiff({
        original: pendingCodeDiff.original,
        modified: nextModified,
      });
    }
  };

  const handleAcceptAllCodeDiff = () => {
    if (!pendingCodeDiff) return;
    setCode(pendingCodeDiff.modified);
    setPendingCodeDiff(null);
    message.success(t("playbooks.code.diffApplied"));
  };

  const handleDiscardAllCodeDiff = () => {
    setPendingCodeDiff(null);
  };

  const handleCodeEditorMount: OnMount = (editor, monaco) => {
    codeEditorRef.current = editor;
    codeMonacoRef.current = monaco;

    editor.onDidChangeCursorSelection((event) => {
      const sel = event.selection;
      if (sel.isEmpty()) {
        setCodeFloatingAction(null);
        return;
      }
      const model = editor.getModel();
      if (!model) return;
      const text = model.getValueInRange(sel);
      if (!text.trim()) {
        setCodeFloatingAction(null);
        return;
      }
      const endPos = {
        lineNumber: sel.endLineNumber,
        column: sel.endColumn,
      };
      const coords = editor.getScrolledVisiblePosition(endPos);
      const layout = editor.getLayoutInfo();
      if (!coords) {
        setCodeFloatingAction(null);
        return;
      }
      const top = Math.min(
        Math.max(8, coords.top + coords.height + 6),
        Math.max(8, layout.height - 40),
      );
      const left = Math.min(
        Math.max(48, coords.left),
        Math.max(48, layout.width - 132),
      );
      setCodeFloatingAction({
        top,
        left,
        startLine: sel.startLineNumber,
        startColumn: sel.startColumn,
        endLine: sel.endLineNumber,
        endColumn: sel.endColumn,
        text,
      });
    });

    editor.onDidScrollChange(() => {
      setCodeFloatingAction(null);
    });

    editor.onDidChangeModelContent(() => {
      const model = editor.getModel();
      if (!model) return;
      setCodeAiReferences((prev) => {
        if (prev.length === 0) return prev;
        let changed = false;
        const next = prev.map((ref) => {
          const range = model.getDecorationRange(ref.decorationId);
          if (!range || range.isEmpty()) {
            if (ref.stale) return ref;
            changed = true;
            return { ...ref, stale: true, text: "" };
          }
          const liveText = model.getValueInRange(range);
          const stale = !liveText.trim();
          if (
            ref.startLine === range.startLineNumber &&
            ref.startColumn === range.startColumn &&
            ref.endLine === range.endLineNumber &&
            ref.endColumn === range.endColumn &&
            ref.text === liveText &&
            ref.stale === stale
          ) {
            return ref;
          }
          changed = true;
          return {
            ...ref,
            startLine: range.startLineNumber,
            startColumn: range.startColumn,
            endLine: range.endLineNumber,
            endColumn: range.endColumn,
            text: liveText,
            stale,
          };
        });
        return changed ? next : prev;
      });
    });
  };

  const handleAddCodeSelectionToChat = () => {
    if (!codeFloatingAction) return;
    const editor = codeEditorRef.current;
    const monaco = codeMonacoRef.current;
    const model = editor?.getModel();
    if (!editor || !monaco || !model) return;

    const range = new monaco.Range(
      codeFloatingAction.startLine,
      codeFloatingAction.startColumn,
      codeFloatingAction.endLine,
      codeFloatingAction.endColumn,
    );
    const liveText = model.getValueInRange(range);
    if (!liveText.trim()) {
      setCodeFloatingAction(null);
      return;
    }

    const [decorationId] = model.deltaDecorations(
      [],
      [
        {
          range,
          options: {
            stickiness:
              monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
          },
        },
      ],
    );
    if (!decorationId) return;

    const newRef: SopAiReference = {
      id: `cref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      decorationId,
      startLine: codeFloatingAction.startLine,
      startColumn: codeFloatingAction.startColumn,
      endLine: codeFloatingAction.endLine,
      endColumn: codeFloatingAction.endColumn,
      text: liveText,
      stale: false,
    };

    setCodeAiReferences((prev) => [...prev, newRef]);
    setCodeFloatingAction(null);
    updateAiSidebarOpen(true);
    setCodePendingInsertRef((prev) => ({
      ref: newRef,
      seq: (prev?.seq ?? 0) + 1,
    }));
  };

  const handleRemoveCodeReference = (refId: string) => {
    setCodeAiReferences((prev) => {
      const target = prev.find((r) => r.id === refId);
      if (target) {
        const model = codeEditorRef.current?.getModel();
        model?.deltaDecorations([target.decorationId], []);
      }
      return prev.filter((r) => r.id !== refId);
    });
  };

  const handleFocusCodeReference = (ref: SopAiReference) => {
    if (ref.stale) {
      message.info(t("playbooks.sop.refStaleTip"));
      return;
    }
    const editor = codeEditorRef.current;
    const monaco = codeMonacoRef.current;
    const model = editor?.getModel();
    if (!editor || !monaco || !model) return;

    const liveRange =
      model.getDecorationRange(ref.decorationId) ??
      new monaco.Range(
        ref.startLine,
        ref.startColumn,
        ref.endLine,
        ref.endColumn,
      );
    if (liveRange.isEmpty()) {
      message.info(t("playbooks.sop.refStaleTip"));
      return;
    }
    editor.revealRangeInCenter(liveRange);
    editor.setSelection(liveRange);
    editor.focus();
  };

  const refineCodeMutation = useMutation({
    mutationFn: async (payload: {
      intent: string;
      activeRefs: SopAiReference[];
      mentions?: PlaybookAiMention[];
    }) => {
      if (!id) throw new Error("Missing playbook id");
      codeStreamAbortRef.current?.abort();
      const controller = new AbortController();
      codeStreamAbortRef.current = controller;

      const schemas = resolveCurrentSchemas();
      const baseCode = pendingCodeDiff ? pendingCodeDiff.modified : code;
      const originalCode = pendingCodeDiff ? pendingCodeDiff.original : code;
      const primaryRef = payload.activeRefs[0];
      const assistantMsgId = `code-ai-${Date.now()}`;
      let accumulated = "";
      let appliedDoc: { content: string; summary: string } | null = null;

      setCodeStreamingStatus("thinking");
      try {
        const done = await streamDevelopWithAiRemote(
          id,
          {
            code: baseCode,
            requirements: sop,
            inputSchema: schemas?.inputSchema ?? {},
            outputSchema: schemas?.outputSchema ?? {},
            instruction: payload.intent,
            ...(payload.mentions ? { mentions: payload.mentions } : {}),
            model: aiChatModel,
            ...(primaryRef
              ? {
                  selectedText: primaryRef.text,
                  startLine: primaryRef.startLine,
                  endLine: primaryRef.endLine,
                }
              : {}),
          },
          {
            onStatus: (status) => setCodeStreamingStatus(status),
            onCompacted: () => message.info(t("playbooks.ai.compacted")),
            onDelta: (delta) => {
              accumulated += delta;
              setCodeAiMessages((prev) => {
                const idx = prev.findIndex((m) => m.id === assistantMsgId);
                if (idx === -1) {
                  return [
                    ...prev,
                    {
                      id: assistantMsgId,
                      role: "assistant",
                      content: accumulated,
                    },
                  ];
                }
                const next = [...prev];
                next[idx] = {
                  id: assistantMsgId,
                  role: "assistant",
                  content: accumulated,
                };
                return next;
              });
            },
            onDocument: (doc) => {
              appliedDoc = doc;
              setPendingCodeDiff({
                original: originalCode,
                modified: doc.content,
              });
              message.success(t("playbooks.sop.diffGenerated"));
            },
          },
          controller.signal,
        );

        if (!accumulated.trim() && (done.replyText || appliedDoc)) {
          const fallbackText =
            done.replyText ||
            (appliedDoc as { summary?: string } | null)?.summary ||
            t("playbooks.ai.codeUpdated");
          setCodeAiMessages((prev) => [
            ...prev,
            {
              id: assistantMsgId,
              role: "assistant",
              content: fallbackText,
              metadata: done.metadata,
            },
          ]);
        } else if (done.metadata) {
          setCodeAiMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, metadata: done.metadata } : m,
            ),
          );
        }
        return done;
      } catch (err) {
        if (controller.signal.aborted) {
          return null;
        }
        throw err;
      } finally {
        if (codeStreamAbortRef.current === controller) {
          codeStreamAbortRef.current = null;
        }
        setCodeStreamingStatus(null);
      }
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.ai.generateFailed"),
      );
    },
  });

  const handleSendCodeAiPrompt = (
    prompt: string,
    usedRefIds: string[],
    mentions?: PlaybookAiMention[],
  ) => {
    const model = codeEditorRef.current?.getModel();
    const activeRefs: SopAiReference[] = [];
    for (const refId of usedRefIds) {
      const found = codeAiReferences.find((r) => r.id === refId);
      if (!found || found.stale) continue;
      if (model) {
        const range = model.getDecorationRange(found.decorationId);
        if (!range || range.isEmpty()) continue;
        const liveText = model.getValueInRange(range);
        if (!liveText.trim()) continue;
        activeRefs.push({
          ...found,
          startLine: range.startLineNumber,
          startColumn: range.startColumn,
          endLine: range.endLineNumber,
          endColumn: range.endColumn,
          text: liveText,
        });
      } else if (found.text.trim()) {
        activeRefs.push(found);
      }
    }

    const cleanPromptForAi = prompt
      .replace(/\[\[ref:([^\]]+)\]\]/g, (_m, rangeLabel: string) => rangeLabel)
      .trim();

    setCodeAiMessages((prev) => [
      ...prev,
      {
        id: `code-user-${Date.now()}`,
        role: "user",
        content: prompt,
      },
    ]);
    refineCodeMutation.mutate({
      intent: cleanPromptForAi,
      activeRefs,
      mentions,
    });
  };

  const handleAiFixVerification = () => {
    if (
      !verificationResult ||
      verificationResult.ok ||
      refineCodeMutation.isPending
    ) {
      return;
    }
    const detailLines: string[] = [];
    if (!verificationResult.staticCheck.ok) {
      const errors = verificationResult.staticCheck.issues.filter(
        (i) => i.severity === "error",
      );
      detailLines.push(t("playbooks.ai.fixStaticFailed"));
      for (const issue of errors) {
        detailLines.push(
          `- [${issue.rule}]${issue.line !== undefined ? ` L${issue.line}` : ""} ${issue.message}`,
        );
      }
    }
    const failedCases = verificationResult.testResults.filter((r) => !r.passed);
    if (failedCases.length > 0) {
      detailLines.push(t("playbooks.ai.fixTestsFailed"));
      for (const tc of failedCases) {
        detailLines.push(
          t("playbooks.ai.fixTestItem", {
            name: tc.name,
            error: tc.error ?? t("playbooks.ai.fixOutputMismatch"),
            expected: JSON.stringify(tc.expectedOutput),
            actual: JSON.stringify(tc.actualOutput ?? null),
          }),
        );
      }
    }

    const fixPrompt = [t("playbooks.ai.fixPromptHeader"), ...detailLines].join(
      "\n",
    );

    updateAiSidebarOpen(true);
    handleSendCodeAiPrompt(fixPrompt, []);
  };

  const handleFixFromTestWorkbench = (payload: TestFailureFixPayload) => {
    if (refineCodeMutation.isPending) return;
    const detailLines: string[] = [];
    if (payload.kind === "static") {
      if (!verificationResult || verificationResult.staticCheck.ok) return;
      const errors = verificationResult.staticCheck.issues.filter(
        (i) => i.severity === "error",
      );
      detailLines.push(t("playbooks.ai.fixStaticFailed"));
      for (const issue of errors) {
        detailLines.push(
          `- [${issue.rule}]${issue.line !== undefined ? ` L${issue.line}` : ""} ${issue.message}`,
        );
      }
    } else {
      detailLines.push(t("playbooks.ai.fixTestsFailed"));
      detailLines.push(
        `- [${payload.testCase.name}] Input: ${JSON.stringify(payload.testCase.input)}`,
      );
      detailLines.push(
        t("playbooks.ai.fixTestItem", {
          name: payload.testCase.name,
          error: payload.result.error ?? t("playbooks.ai.fixOutputMismatch"),
          expected: JSON.stringify(payload.result.expectedOutput),
          actual: JSON.stringify(payload.result.actualOutput ?? null),
        }),
      );
    }

    const fixPrompt = [t("playbooks.ai.fixPromptHeader"), ...detailLines].join(
      "\n",
    );
    setStep(2, { advance: true });
    updateAiSidebarOpen(true);
    handleSendCodeAiPrompt(fixPrompt, []);
  };

  if (detailQuery.isLoading) {
    return (
      <PageContainer title={false}>
        <div
          style={{
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            minHeight: 320,
          }}
        >
          <Spin size="large" />
        </div>
      </PageContainer>
    );
  }

  const fn = detailQuery.data;
  if (!fn) {
    return (
      <PageContainer title={false}>
        <Result
          status="404"
          title={t("playbooks.notFound")}
          extra={
            <Button
              type="primary"
              onClick={() =>
                navigate(
                  withTenantQuery("/workspace/playbooks", activeTenantCode),
                )
              }
            >
              {t("playbooks.backToList")}
            </Button>
          }
        />
      </PageContainer>
    );
  }

  const renderStageOverlay = (label: string) => (
    <div
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 20,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 12,
        background:
          mode === "dark"
            ? "rgba(20, 20, 20, 0.72)"
            : "rgba(255, 255, 255, 0.78)",
        backdropFilter: "blur(2px)",
        borderRadius: token.borderRadiusLG,
      }}
    >
      <Spin size="large" />
      <Text strong style={{ fontSize: 14 }}>
        {label}
      </Text>
    </div>
  );

  const gateDone =
    gateSteps !== null &&
    !generating &&
    gateSteps.every((s) => s.status === "passed" || s.status === "skipped");

  return (
    <PageContainer
      title={fn.name}
      subTitle={
        <Text
          style={{
            color: token.colorTextTertiary,
            fontSize: 13,
          }}
        >
          {fn.code}
        </Text>
      }
      tags={
        <Space size={6}>
          <Tag color={STATUS_TAG_COLOR[fn.status]}>
            {t(`playbooks.status.${fn.status}` as MessageKey)}
          </Tag>
          {fn.activeVersion && <Tag color="blue">v{fn.activeVersion}</Tag>}
        </Space>
      }
      onBack={() =>
        navigate(withTenantQuery("/workspace/playbooks", activeTenantCode))
      }
      extra={[
        <Button
          key="versions"
          type="text"
          icon={<HistoryOutlined />}
          onClick={() => setVersionsOpen(true)}
        >
          {t("playbooks.action.versions")}
        </Button>,
        ...(canWrite
          ? [
              <Button
                key="settings"
                type="text"
                icon={<SettingOutlined />}
                onClick={() => {
                  settingsForm.setFieldsValue({
                    name: fn.name,
                    description: fn.description,
                    iconUrl: null,
                  });
                  setSettingsOpen(true);
                }}
              >
                {t("playbooks.action.settings")}
              </Button>,
            ]
          : []),
      ]}
    >
      <Space
        direction="vertical"
        size={16}
        style={{ width: "100%" }}
        styles={{ item: { minWidth: 0 } }}
      >
        {/* Block 1: Steps Navigation Card */}
        <Card
          title={
            <Space size={8}>
              <StepsFlowIcon size={14} color={token.colorTextSecondary} />
              <span>{t("playbooks.stepsCard.title")}</span>
            </Space>
          }
          extra={
            <Space size={8}>
              {canWrite &&
                fn.activeVersionId &&
                (fn.hasDraft || hasUnsavedChanges) && (
                  <Button
                    icon={<UndoOutlined />}
                    loading={resetDraftMutation.isPending}
                    onClick={() => {
                      const targetVersionId = fn.activeVersionId;
                      if (!targetVersionId) return;
                      modal.confirm({
                        title: t("playbooks.action.reset"),
                        content: t("playbooks.confirm.resetDraft", {
                          version: fn.activeVersion ?? 1,
                        }),
                        okButtonProps: { danger: true },
                        onOk: () =>
                          resetDraftMutation.mutateAsync(targetVersionId),
                      });
                    }}
                  >
                    {t("playbooks.action.reset")}
                  </Button>
                )}
              {step < STEP_KEYS.length - 1 && (
                <Button
                  type="primary"
                  icon={<ArrowRightOutlined />}
                  loading={
                    confirmStageMutation.isPending ||
                    (step === 3 && verifyMutation.isPending)
                  }
                  disabled={
                    step === 3 &&
                    (Boolean(runningCaseId) ||
                      fn.stages.test.status === "failed")
                  }
                  onClick={async () => {
                    const nextStep = step + 1;
                    const currentStageKey = STEP_KEYS[step];
                    let latestDetail = fn;
                    if (
                      canWrite &&
                      (currentStageKey === "requirements" ||
                        currentStageKey === "design" ||
                        currentStageKey === "develop")
                    ) {
                      try {
                        latestDetail =
                          await confirmStageMutation.mutateAsync(
                            currentStageKey,
                          );
                      } catch {
                        return;
                      }
                    } else if (currentStageKey === "test") {
                      if (fn.stages.test.status !== "passed") {
                        if (!canWrite) return;
                        try {
                          const ran = await verifyMutation.mutateAsync();
                          latestDetail = ran.latest;
                          if (latestDetail.stages.test.status !== "passed") {
                            return;
                          }
                        } catch {
                          return;
                        }
                      }
                    } else if (
                      canWrite &&
                      hasUnsavedChanges &&
                      !saveDraftMutation.isPending
                    ) {
                      saveDraftMutation.mutate({ silent: true });
                    }
                    setStep(nextStep, { advance: true });
                    if (nextStep === 1 && !isDefaultOrEmptySop) {
                      const needDesignGen =
                        (isSchemaEmpty(inputSchemaText) &&
                          isSchemaEmpty(outputSchemaText)) ||
                        latestDetail.stages.design.status === "pending";
                      if (
                        needDesignGen &&
                        !aiGenerateDesignMutation.isPending
                      ) {
                        setDesignStageGenerating(true);
                        aiGenerateDesignMutation.mutate();
                      }
                    } else if (nextStep === 2 && !isDefaultOrEmptySop) {
                      const needDevelopGen =
                        !code.trim() ||
                        code.trim() === DEFAULT_TEMPLATE_CODE.trim() ||
                        latestDetail.stages.develop.status === "pending";
                      if (needDevelopGen && !generating) {
                        const currentSchemas = resolveCurrentSchemas();
                        if (currentSchemas) {
                          void handleGenerateWithGate({
                            sop,
                            inputSchema: currentSchemas.inputSchema,
                            outputSchema: currentSchemas.outputSchema,
                            testCases,
                          });
                        }
                      }
                    } else if (
                      nextStep === 3 &&
                      latestDetail.stages.test.status === "pending" &&
                      !verifyMutation.isPending
                    ) {
                      verifyMutation.mutate();
                    }
                  }}
                >
                  {t("playbooks.action.nextStep")}
                </Button>
              )}
            </Space>
          }
          style={{ borderRadius: token.borderRadiusLG }}
          styles={{
            header: { height: 52, minHeight: 52, padding: "0 24px" },
            body: { padding: "22px 24px" },
          }}
        >
          <style>{`.pc-playbook-steps .pc-step-tail-done .ant-steps-item-title::after { background-color: ${token.colorPrimary} !important; }`}</style>
          <Steps
            className="pc-playbook-steps"
            size="small"
            current={step}
            onChange={(nextStep) => {
              const firstUnmet = PLAYBOOK_GATE_STAGES.findIndex(
                (k) => fn.stages[k]?.status !== "passed",
              );
              const maxAllowed =
                firstUnmet === -1 ? STEP_KEYS.length - 1 : firstUnmet;
              if (nextStep <= maxAllowed) {
                setStep(nextStep, { advance: true });
              }
            }}
            items={STEP_KEYS.map((key, idx) => {
              const titleMap: Record<(typeof STEP_KEYS)[number], string> = {
                requirements: "需求",
                design: "设计",
                develop: "开发",
                test: "测试",
                release: "发布",
              };
              const firstUnmet = PLAYBOOK_GATE_STAGES.findIndex(
                (k) => fn.stages[k]?.status !== "passed",
              );
              const maxAllowed =
                firstUnmet === -1 ? STEP_KEYS.length - 1 : firstUnmet;
              const isCompleted =
                key === "release"
                  ? false
                  : firstUnmet === -1 || idx < firstUnmet;
              const isFailed =
                !isCompleted &&
                idx === firstUnmet &&
                key !== "release" &&
                fn.stages[key]?.status === "failed";
              return {
                title: titleMap[key],
                disabled: idx > maxAllowed,
                className:
                  idx < STEP_KEYS.length - 1 && isCompleted
                    ? "pc-step-tail-done"
                    : undefined,
                status:
                  idx === step
                    ? "process"
                    : isCompleted
                      ? "finish"
                      : isFailed
                        ? "error"
                        : "wait",
              };
            })}
          />
        </Card>

        {/* Block 2: Step 0 uses 3 independent Card containers with left/right expand buttons */}
        {step === 0 ? (
          <div
            ref={sopWorkspaceRef}
            style={{
              display: "flex",
              alignItems: "stretch",
              height: "calc(100vh - 96px)",
              minHeight: 650,
            }}
          >
            <div
              aria-hidden={!outlineOpen}
              style={{
                width: outlineOpen ? outlineWidth : 0,
                flexShrink: 0,
                height: "100%",
                overflow: "hidden",
                opacity: outlineOpen ? 1 : 0,
                transform: outlineOpen ? "translateX(0)" : "translateX(-12px)",
                pointerEvents: outlineOpen ? "auto" : "none",
                transition:
                  draggingPane === "outline" ? "none" : PANEL_TRANSITION,
              }}
            >
              <SopOutlinePane
                headings={sopHeadings}
                activeHeadingId={activeHeadingId}
                width={outlineWidth}
                onSelectHeading={handleSelectHeading}
                onClose={() => updateOutlineOpen(false)}
              />
            </div>

            {/* Drag handle between Outline and SOP */}
            <div
              aria-hidden={!outlineOpen}
              onMouseDown={(e) => outlineOpen && startPaneResize("outline", e)}
              onDoubleClick={() => {
                setOutlineWidth(DEFAULT_OUTLINE_WIDTH);
                try {
                  window.localStorage.setItem(
                    OUTLINE_WIDTH_STORAGE_KEY,
                    String(DEFAULT_OUTLINE_WIDTH),
                  );
                } catch {
                  // ignore
                }
              }}
              onMouseEnter={() => setHoveredSplitter("outline")}
              onMouseLeave={() => setHoveredSplitter(null)}
              style={{
                width: outlineOpen ? 16 : 0,
                flexShrink: 0,
                cursor: outlineOpen ? "col-resize" : "default",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                overflow: "hidden",
                pointerEvents: outlineOpen ? "auto" : "none",
                transition:
                  draggingPane === "outline"
                    ? "none"
                    : "width 0.24s cubic-bezier(0.22, 1, 0.36, 1)",
              }}
            >
              <div
                style={{
                  width: 3,
                  height:
                    draggingPane === "outline" || hoveredSplitter === "outline"
                      ? 48
                      : 0,
                  borderRadius: 2,
                  background:
                    draggingPane === "outline"
                      ? token.colorPrimary
                      : token.colorBorder,
                  opacity:
                    draggingPane === "outline" || hoveredSplitter === "outline"
                      ? 1
                      : 0,
                  transition:
                    "height 0.16s ease, opacity 0.16s ease, background-color 0.16s ease",
                }}
              />
            </div>

            <Card
              title={
                <Space size={6}>
                  {!outlineOpen && (
                    <Tooltip title={t("playbooks.sop.outlineTitle")}>
                      <Button
                        size="small"
                        type="text"
                        icon={<MenuUnfoldOutlined />}
                        aria-label={t("playbooks.sop.outlineTitle")}
                        onClick={() => updateOutlineOpen(true)}
                      />
                    </Tooltip>
                  )}
                  <FileTextOutlined
                    style={{ fontSize: 13, color: token.colorTextSecondary }}
                  />
                  <span>{t("playbooks.step.sop")}</span>
                </Space>
              }
              extra={
                <Space size={10}>
                  {canWrite && pendingSopDiff ? (
                    <>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {t("playbooks.sop.diffPendingCount", {
                          count: pendingHunkCount,
                        })}
                      </Text>
                      <Button
                        size="small"
                        onClick={() => setPendingSopDiff(null)}
                      >
                        {t("playbooks.sop.diffDiscard")}
                      </Button>
                      <Button
                        size="small"
                        type="primary"
                        onClick={() => {
                          setSop(pendingSopDiff.modified);
                          invalidateDownstreamFrom(0);
                          setPendingSopDiff(null);

                          message.success(t("playbooks.sop.diffApplied"));
                        }}
                      >
                        {t("playbooks.sop.diffApply")}
                      </Button>
                    </>
                  ) : (
                    <SopViewModeSwitcher
                      value={sopViewMode}
                      onChange={(nextMode) => {
                        setSopViewMode(nextMode);
                        if (nextMode === "preview") {
                          setFloatingAction(null);
                        }
                      }}
                    />
                  )}
                </Space>
              }
              style={{
                flex: 1,
                minWidth: 0,
                height: "100%",
                display: "flex",
                flexDirection: "column",
                borderRadius: token.borderRadiusLG,
              }}
              styles={{
                header: {
                  height: 48,
                  minHeight: 48,
                  padding: "0 20px",
                  flexShrink: 0,
                  marginBottom: 0,
                },
                body: {
                  flex: 1,
                  minHeight: 0,
                  padding: 0,
                  overflow: "hidden",
                },
              }}
            >
              {pendingSopDiff ? (
                <SopDiffReview
                  original={pendingSopDiff.original}
                  modified={pendingSopDiff.modified}
                  height="100%"
                  scrollToLine={diffScrollTarget}
                  onAcceptHunk={handleAcceptSopHunk}
                  onRejectHunk={handleRejectSopHunk}
                />
              ) : sopViewMode === "preview" ? (
                <SopMarkdownPreview
                  content={sop}
                  scrollToLine={diffScrollTarget}
                />
              ) : (
                <div
                  style={{
                    display: "flex",
                    width: "100%",
                    height: "100%",
                  }}
                >
                  <div
                    style={{
                      position: "relative",
                      flex: 1,
                      minWidth: 0,
                      height: "100%",
                    }}
                  >
                    <Editor
                      height="100%"
                      language="markdown"
                      theme={monacoTheme}
                      beforeMount={registerPlaycraftMonacoThemes}
                      value={sop}
                      onChange={(val) => {
                        setSop(val ?? "");
                        invalidateDownstreamFrom(0);
                      }}
                      onMount={(editor, monaco) => {
                        sopEditorRef.current = editor;
                        sopMonacoRef.current = monaco;

                        const updateFloatingSelection = () => {
                          const pos = editor.getPosition();
                          if (pos) {
                            setSopCursorLine(pos.lineNumber);
                          }
                          if (!canWrite) {
                            setFloatingAction(null);
                            return;
                          }
                          const sel = editor.getSelection();
                          const model = editor.getModel();
                          if (!sel || !model || sel.isEmpty()) {
                            setFloatingAction(null);
                            return;
                          }
                          const text = model.getValueInRange(sel);
                          if (!text.trim()) {
                            setFloatingAction(null);
                            return;
                          }
                          const endPos = editor.getScrolledVisiblePosition({
                            lineNumber: sel.endLineNumber,
                            column: sel.endColumn,
                          });
                          const layout = editor.getLayoutInfo();
                          if (
                            !endPos ||
                            endPos.top < 0 ||
                            endPos.top > layout.height - 24
                          ) {
                            setFloatingAction(null);
                            return;
                          }
                          const pillWidth = 104;
                          const pillHeight = 30;
                          const top =
                            endPos.top + endPos.height + 6 + pillHeight >
                            layout.height
                              ? Math.max(8, endPos.top - pillHeight - 6)
                              : endPos.top + endPos.height + 6;
                          const left = Math.min(
                            Math.max(12, endPos.left),
                            Math.max(12, layout.width - pillWidth - 16),
                          );
                          setFloatingAction({
                            top,
                            left,
                            startLine: sel.startLineNumber,
                            startColumn: sel.startColumn,
                            endLine: sel.endLineNumber,
                            endColumn: sel.endColumn,
                            text,
                          });
                        };

                        editor.onDidChangeCursorSelection(
                          updateFloatingSelection,
                        );
                        editor.onDidScrollChange(() => {
                          updateFloatingSelection();
                          if (scrollSyncSourceRef.current === "preview") return;
                          const previewEl = previewScrollRef.current;
                          if (!previewEl) return;
                          const maxEditor =
                            editor.getScrollHeight() -
                            editor.getLayoutInfo().height;
                          const maxPreview =
                            previewEl.scrollHeight - previewEl.clientHeight;
                          if (maxEditor <= 0 || maxPreview <= 0) return;
                          const ratio = Math.min(
                            1,
                            Math.max(0, editor.getScrollTop() / maxEditor),
                          );
                          lockScrollSync("editor");
                          previewEl.scrollTop = ratio * maxPreview;
                        });

                        // Live-sync all pinned reference coordinates as the user edits the SOP
                        editor.onDidChangeModelContent(() => {
                          const model = editor.getModel();
                          if (!model) return;
                          setAiReferences((prev) => {
                            if (prev.length === 0) return prev;
                            return prev.map((ref) => {
                              const liveRange = model.getDecorationRange(
                                ref.decorationId,
                              );
                              if (!liveRange || liveRange.isEmpty()) {
                                return ref.stale
                                  ? ref
                                  : { ...ref, stale: true, text: "" };
                              }
                              const liveText = model.getValueInRange(liveRange);
                              if (!liveText.trim()) {
                                return ref.stale
                                  ? ref
                                  : { ...ref, stale: true, text: "" };
                              }
                              return {
                                ...ref,
                                startLine: liveRange.startLineNumber,
                                startColumn: liveRange.startColumn,
                                endLine: liveRange.endLineNumber,
                                endColumn: liveRange.endColumn,
                                text: liveText,
                                stale: false,
                              };
                            });
                          });
                        });
                      }}
                      options={{
                        readOnly: !canWrite,
                        contextmenu: false,
                        fixedOverflowWidgets: true,
                        minimap: { enabled: false },
                        ...MONACO_GUTTER_OPTIONS,
                        renderLineHighlight: "line",
                        wordWrap: "on",
                        fontFamily: SOP_PROSE_FONT_FAMILY,
                        disableMonospaceOptimizations: true,
                        fontSize: 13,
                        lineHeight: 22,
                        padding: { top: 14, bottom: 14 },
                        unicodeHighlight: {
                          ambiguousCharacters: false,
                          invisibleCharacters: false,
                        },
                        scrollBeyondLastLine: false,
                        scrollbar: { alwaysConsumeMouseWheel: false },
                        automaticLayout: true,
                      }}
                    />

                    {floatingAction && (
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={handleAddSelectionToChat}
                        style={{
                          position: "absolute",
                          top: floatingAction.top,
                          left: floatingAction.left,
                          zIndex: 20,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          height: 28,
                          padding: "0 10px",
                          borderRadius: token.borderRadius,
                          border: `1px solid ${ai.softBorder}`,
                          background: token.colorBgElevated,
                          boxShadow: token.boxShadowSecondary,
                          color: ai.accent,
                          fontSize: 12,
                          fontWeight: 500,
                          cursor: "pointer",
                          transition:
                            "transform 0.15s ease, box-shadow 0.15s ease",
                        }}
                      >
                        <AiSparkleIcon size={13} tone="gradient" />
                        <span>{t("playbooks.sop.addToChat")}</span>
                      </button>
                    )}
                  </div>

                  {sopViewMode === "split" && (
                    <div
                      style={{
                        flex: 1,
                        minWidth: 0,
                        height: "100%",
                        borderLeft: `1px solid ${token.colorBorderSecondary}`,
                      }}
                    >
                      <SopMarkdownPreview
                        content={sop}
                        scrollToLine={diffScrollTarget}
                        scrollContainerRef={previewScrollRef}
                        onScroll={handlePreviewScroll}
                      />
                    </div>
                  )}
                </div>
              )}
            </Card>

            {/* Drag handle between SOP and AI Assistant */}
            <div
              aria-hidden={!aiSidebarOpen}
              onMouseDown={(e) => aiSidebarOpen && startPaneResize("ai", e)}
              onDoubleClick={() => {
                setAiSidebarWidth(DEFAULT_AI_WIDTH);
                try {
                  window.localStorage.setItem(
                    AI_WIDTH_STORAGE_KEY,
                    String(DEFAULT_AI_WIDTH),
                  );
                } catch {
                  // ignore
                }
              }}
              onMouseEnter={() => setHoveredSplitter("ai")}
              onMouseLeave={() => setHoveredSplitter(null)}
              style={{
                width: aiSidebarOpen ? 16 : 0,
                flexShrink: 0,
                cursor: aiSidebarOpen ? "col-resize" : "default",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                overflow: "hidden",
                pointerEvents: aiSidebarOpen ? "auto" : "none",
                transition:
                  draggingPane === "ai"
                    ? "none"
                    : "width 0.24s cubic-bezier(0.22, 1, 0.36, 1)",
              }}
            >
              <div
                style={{
                  width: 3,
                  height:
                    draggingPane === "ai" || hoveredSplitter === "ai" ? 48 : 0,
                  borderRadius: 2,
                  background:
                    draggingPane === "ai"
                      ? token.colorPrimary
                      : token.colorBorder,
                  opacity:
                    draggingPane === "ai" || hoveredSplitter === "ai" ? 1 : 0,
                  transition:
                    "height 0.16s ease, opacity 0.16s ease, background-color 0.16s ease",
                }}
              />
            </div>

            <div
              aria-hidden={!aiSidebarOpen}
              style={{
                width: aiSidebarOpen ? aiSidebarWidth : 0,
                flexShrink: 0,
                height: "100%",
                overflow: "hidden",
                opacity: aiSidebarOpen ? 1 : 0,
                transform: aiSidebarOpen ? "translateX(0)" : "translateX(12px)",
                pointerEvents: aiSidebarOpen ? "auto" : "none",
                transition: draggingPane === "ai" ? "none" : PANEL_TRANSITION,
              }}
            >
              <PlaybookAiSidebar
                messages={aiMessages}
                loading={draftSopMutation.isPending}
                canWrite={canWrite}
                isRefining={isRefiningSop}
                hasPendingDiff={Boolean(pendingSopDiff)}
                pendingHunkCount={pendingHunkCount}
                references={aiReferences}
                pendingInsert={pendingInsertRef}
                width={aiSidebarWidth}
                model={aiChatModel}
                streamingStatus={sopStreamingStatus}
                onStop={() => sopStreamAbortRef.current?.abort()}
                onModelChange={handleAiChatModelChange}
                onFocusReference={handleFocusReference}
                onRemoveReference={handleRemoveReference}
                onSend={handleSendAiPrompt}
                onClearChat={() => {
                  setAiMessages([]);
                  if (id) {
                    void clearPlaybookAiMessages(id, "requirements").catch(
                      () => {
                        // Non-blocking cleanup failure
                      },
                    );
                  }
                }}
                onClose={() => updateAiSidebarOpen(false)}
              />
            </div>
          </div>
        ) : step === 1 ? (
          /* Block 2: Step 1 (Design: Schema + Dependencies + TDD Tests + AI Assistant) */
          <div
            ref={sopWorkspaceRef}
            style={{
              display: "flex",
              alignItems: "stretch",
              height: "calc(100vh - 96px)",
              minHeight: 650,
            }}
          >
            <div
              style={{
                position: "relative",
                flex: 1,
                minWidth: 0,
                height: "100%",
                borderRadius: token.borderRadiusLG,
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  height: "100%",
                  overflowY: "auto",
                  scrollbarWidth: "none",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 16,
                    width: "100%",
                    minWidth: 0,
                  }}
                >
                  <PlaybookDiagramCard
                    diagram={diagram}
                    canWrite={canWrite}
                    generating={aiGenerateDiagramMutation.isPending}
                    onRegenerate={() => {
                      if (!sop.trim()) {
                        message.warning(t("playbooks.sop.requiredForGenerate"));
                        return;
                      }
                      aiGenerateDiagramMutation.mutate();
                    }}
                  />
                  <SchemaPanelCard
                    inputSchemaText={inputSchemaText}
                    outputSchemaText={outputSchemaText}
                    canWrite={canWrite}
                    aiExtracting={aiExtractSchemasMutation.isPending}
                    aiSidebarOpen={aiSidebarOpen}
                    onOpenAiSidebar={() => updateAiSidebarOpen(true)}
                    onChangeInputSchemaText={(next) => {
                      setInputSchemaText(next);
                      invalidateDownstreamFrom(1);
                    }}
                    onChangeOutputSchemaText={(next) => {
                      setOutputSchemaText(next);
                      invalidateDownstreamFrom(1);
                    }}
                    onAiExtract={() => {
                      if (!sop.trim()) {
                        message.warning(t("playbooks.sop.requiredForGenerate"));
                        return;
                      }
                      aiExtractSchemasMutation.mutate("both");
                    }}
                  />
                  <Card
                    title="依赖"
                    style={{ borderRadius: token.borderRadiusLG }}
                    styles={{
                      header: { height: 48, minHeight: 48, padding: "0 24px" },
                      body: { padding: 24 },
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 20,
                      }}
                    >
                      <ConnectorBindingsCard
                        embedded
                        playbookId={fn.id}
                        bindings={connectorBindings}
                        canWrite={canWrite}
                        onChangeBindings={(next) => {
                          setConnectorBindings(next);
                          invalidateDownstreamFrom(1);
                        }}
                      />
                      <PlaybookBindingsCard
                        embedded
                        playbookId={fn.id}
                        bindings={playbookBindings}
                        canWrite={canWrite}
                        onChangeBindings={(next) => {
                          setPlaybookBindings(next);
                          invalidateDownstreamFrom(1);
                        }}
                      />
                      <ModelBindingsCard
                        embedded
                        playbookId={fn.id}
                        bindings={modelBindings}
                        canWrite={canWrite}
                        onChangeBindings={(next) => {
                          setModelBindings(next);
                          invalidateDownstreamFrom(1);
                        }}
                      />
                    </div>
                  </Card>
                  <TestSuiteCard
                    testCases={testCases}
                    inputSchemaText={inputSchemaText}
                    outputSchemaText={outputSchemaText}
                    canWrite={canWrite}
                    aiGenerating={aiTestsMutation.isPending}
                    aiSidebarOpen={aiSidebarOpen}
                    onOpenAiSidebar={() => updateAiSidebarOpen(true)}
                    onChangeTestCases={(next) => {
                      setTestCases(next);
                      invalidateDownstreamFrom(1);
                    }}
                    onAiGenerate={() => {
                      if (!sop.trim()) {
                        message.warning(t("playbooks.sop.requiredForGenerate"));
                        return;
                      }
                      aiTestsMutation.mutate();
                    }}
                  />
                </div>
              </div>
              {designStageGenerating && renderStageOverlay("生成中…")}
            </div>
            {/* Drag handle between Design cards and AI Assistant */}
            <div
              aria-hidden={!aiSidebarOpen}
              onMouseDown={(e) => aiSidebarOpen && startPaneResize("ai", e)}
              onDoubleClick={() => {
                setAiSidebarWidth(DEFAULT_AI_WIDTH);
                try {
                  window.localStorage.setItem(
                    AI_WIDTH_STORAGE_KEY,
                    String(DEFAULT_AI_WIDTH),
                  );
                } catch {
                  // ignore
                }
              }}
              onMouseEnter={() => setHoveredSplitter("ai")}
              onMouseLeave={() => setHoveredSplitter(null)}
              style={{
                width: aiSidebarOpen ? 16 : 0,
                flexShrink: 0,
                cursor: aiSidebarOpen ? "col-resize" : "default",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                overflow: "hidden",
                pointerEvents: aiSidebarOpen ? "auto" : "none",
                transition:
                  draggingPane === "ai"
                    ? "none"
                    : "width 0.24s cubic-bezier(0.22, 1, 0.36, 1)",
              }}
            >
              <div
                style={{
                  width: 3,
                  height:
                    draggingPane === "ai" || hoveredSplitter === "ai" ? 48 : 0,
                  borderRadius: 2,
                  background:
                    draggingPane === "ai"
                      ? token.colorPrimary
                      : token.colorBorder,
                  opacity:
                    draggingPane === "ai" || hoveredSplitter === "ai" ? 1 : 0,
                  transition:
                    "height 0.16s ease, opacity 0.16s ease, background-color 0.16s ease",
                }}
              />
            </div>

            {aiSidebarOpen && (
              <div
                style={{
                  width: aiSidebarWidth,
                  flexShrink: 0,
                  height: "100%",
                }}
              >
                <PlaybookAiSidebar
                  messages={schemaAiMessages}
                  loading={schemaChatMutation.isPending}
                  canWrite={canWrite}
                  isRefining
                  hasPendingDiff={false}
                  pendingHunkCount={0}
                  references={[]}
                  pendingInsert={null}
                  width={aiSidebarWidth}
                  model={aiChatModel}
                  welcomeText={t("playbooks.ai.schemaWelcome")}
                  quickActions={[
                    t("playbooks.ai.schemaQuickMatch"),
                    t("playbooks.ai.schemaQuickCoverage"),
                    t("playbooks.ai.schemaQuickValidate"),
                  ]}
                  streamingStatus={schemaStreamingStatus}
                  onStop={() => schemaStreamAbortRef.current?.abort()}
                  onModelChange={handleAiChatModelChange}
                  onFocusReference={() => {}}
                  onRemoveReference={() => {}}
                  onSend={handleSendSchemaAiPrompt}
                  onClearChat={() => {
                    setSchemaAiMessages([]);
                    if (id) {
                      void clearPlaybookAiMessages(id, "design").catch(() => {
                        // Non-blocking cleanup failure
                      });
                    }
                  }}
                  onClose={() => updateAiSidebarOpen(false)}
                />
              </div>
            )}
          </div>
        ) : step === 2 ? (
          /* Block 2: Step 2 (Develop: Code + AI Assistant 2-pane workbench) */
          <div
            ref={codeWorkspaceRef}
            style={{
              display: "flex",
              alignItems: "stretch",
              height: "calc(100vh - 96px)",
              minHeight: 650,
            }}
          >
            <div
              style={{
                position: "relative",
                flex: 1,
                minWidth: 0,
                display: "flex",
              }}
            >
              <CodeEditorCard
                code={code}
                references={[]}
                canWrite={canWrite}
                verifying={verifyMutation.isPending}
                generating={generating}
                aiFixing={refineCodeMutation.isPending}
                aiSidebarOpen={aiSidebarOpen}
                gateSteps={gateSteps}
                gateDone={gateDone}
                verificationResult={verificationResult}
                verificationStale={Boolean(
                  verificationResult &&
                    verifiedCodeSnapshot !== null &&
                    verifiedCodeSnapshot !== code,
                )}
                pendingDiff={pendingCodeDiff}
                floatingAction={codeFloatingAction}
                onChangeCode={setCode}
                onEditorMount={handleCodeEditorMount}
                onAddSelectionToChat={handleAddCodeSelectionToChat}
                onAcceptDiffHunk={handleAcceptCodeHunk}
                onRejectDiffHunk={handleRejectCodeHunk}
                onAcceptAllDiff={handleAcceptAllCodeDiff}
                onDiscardAllDiff={handleDiscardAllCodeDiff}
                onRunVerify={() => verifyMutation.mutate()}
                onAiFix={handleAiFixVerification}
                onOpenAiSidebar={() => updateAiSidebarOpen(true)}
                onDismissGate={() => setGateSteps(null)}
                onDismissVerification={() => {
                  setVerificationResult(null);
                  setVerifiedCodeSnapshot(null);
                }}
              />
              {generating && renderStageOverlay("生成中…")}
            </div>

            {/* Drag handle between Code and AI Assistant */}
            <div
              aria-hidden={!aiSidebarOpen}
              onMouseDown={(e) => aiSidebarOpen && startPaneResize("ai", e)}
              onDoubleClick={() => {
                setAiSidebarWidth(DEFAULT_AI_WIDTH);
                try {
                  window.localStorage.setItem(
                    AI_WIDTH_STORAGE_KEY,
                    String(DEFAULT_AI_WIDTH),
                  );
                } catch {
                  // ignore
                }
              }}
              onMouseEnter={() => setHoveredSplitter("ai")}
              onMouseLeave={() => setHoveredSplitter(null)}
              style={{
                width: aiSidebarOpen ? 16 : 0,
                flexShrink: 0,
                cursor: aiSidebarOpen ? "col-resize" : "default",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                overflow: "hidden",
                pointerEvents: aiSidebarOpen ? "auto" : "none",
                transition:
                  draggingPane === "ai"
                    ? "none"
                    : "width 0.24s cubic-bezier(0.22, 1, 0.36, 1)",
              }}
            >
              <div
                style={{
                  width: 3,
                  height:
                    draggingPane === "ai" || hoveredSplitter === "ai" ? 48 : 0,
                  borderRadius: 2,
                  background:
                    draggingPane === "ai"
                      ? token.colorPrimary
                      : token.colorBorder,
                  opacity:
                    draggingPane === "ai" || hoveredSplitter === "ai" ? 1 : 0,
                  transition:
                    "height 0.16s ease, opacity 0.16s ease, background-color 0.16s ease",
                }}
              />
            </div>

            <div
              aria-hidden={!aiSidebarOpen}
              style={{
                width: aiSidebarOpen ? aiSidebarWidth : 0,
                flexShrink: 0,
                height: "100%",
                overflow: "hidden",
                opacity: aiSidebarOpen ? 1 : 0,
                transform: aiSidebarOpen ? "translateX(0)" : "translateX(12px)",
                pointerEvents: aiSidebarOpen ? "auto" : "none",
                transition: draggingPane === "ai" ? "none" : PANEL_TRANSITION,
              }}
            >
              <PlaybookAiSidebar
                messages={codeAiMessages}
                loading={refineCodeMutation.isPending}
                canWrite={canWrite && !generating}
                isRefining
                hasPendingDiff={Boolean(pendingCodeDiff)}
                pendingHunkCount={pendingCodeHunkCount}
                references={codeAiReferences}
                pendingInsert={codePendingInsertRef}
                width={aiSidebarWidth}
                model={aiChatModel}
                welcomeText={t("playbooks.code.aiWelcome")}
                quickActions={[
                  t("playbooks.code.quickGuard"),
                  t("playbooks.code.quickOptimize"),
                ]}
                streamingStatus={codeStreamingStatus}
                onStop={() => codeStreamAbortRef.current?.abort()}
                onModelChange={handleAiChatModelChange}
                onFocusReference={handleFocusCodeReference}
                onRemoveReference={handleRemoveCodeReference}
                onSend={handleSendCodeAiPrompt}
                onClearChat={() => {
                  setCodeAiMessages([]);
                  if (id) {
                    void clearPlaybookAiMessages(id, "develop").catch(() => {
                      // Non-blocking cleanup failure
                    });
                  }
                }}
                onClose={() => updateAiSidebarOpen(false)}
              />
            </div>
          </div>
        ) : step === 3 ? (
          /* Block 2: Step 3 (Test: Master-Detail workbench) */
          <div
            style={{
              position: "relative",
              borderRadius: token.borderRadiusLG,
              overflow: "hidden",
            }}
          >
            <PlaybookTestWorkbench
              testCases={testCases}
              inputSchemaText={inputSchemaText}
              outputSchemaText={outputSchemaText}
              verificationResult={verificationResult}
              canWrite={canWrite}
              runningAll={verifyMutation.isPending}
              runningCaseId={runningCaseId}
              hasPendingCodeDiff={Boolean(pendingCodeDiff)}
              onRunAll={() => verifyMutation.mutate()}
              onRunSingleCase={(caseId, overrideCases) =>
                verifySingleCaseMutation.mutate({ caseId, overrideCases })
              }
              onFixInDevelop={handleFixFromTestWorkbench}
              onChangeTestCases={(next) => {
                const prevMap = new Map(testCases.map((c) => [c.id, c]));
                setTestCases(next);
                setVerificationResult((prevResult) => {
                  if (!prevResult) return null;
                  const keptResults = prevResult.testResults
                    .filter((res) => {
                      const nextCase = next.find((c) => c.id === res.id);
                      const prevCase = prevMap.get(res.id);
                      if (!nextCase || !prevCase) return false;
                      return (
                        JSON.stringify(prevCase.input) ===
                          JSON.stringify(nextCase.input) &&
                        JSON.stringify(prevCase.expectedOutput) ===
                          JSON.stringify(nextCase.expectedOutput)
                      );
                    })
                    .map((res) => {
                      const nextCase = next.find((c) => c.id === res.id);
                      return nextCase ? { ...res, name: nextCase.name } : res;
                    });
                  const allCovered =
                    keptResults.length === next.length &&
                    keptResults.every((r) => r.passed);
                  return {
                    ...prevResult,
                    ok: prevResult.staticCheck.ok && allCovered,
                    testResults: keptResults,
                  };
                });
                queryClient.setQueryData<PlaybookDetail>(
                  ["playbook-detail", fn.id],
                  (old) =>
                    old
                      ? {
                          ...old,
                          stages: {
                            ...old.stages,
                            test: createEmptyStageGate("pending"),
                          },
                        }
                      : old,
                );
                invalidateDownstreamFrom(3);
              }}
            />
            {verifyMutation.isPending && renderStageOverlay("测试中…")}
          </div>
        ) : (
          /* Block 2: Step 4 (Release: 4-stage gate checklist + changelog + publish) */
          <Card
            title={
              <Space size={6}>
                <CloudUploadOutlined
                  style={{ fontSize: 14, color: token.colorTextSecondary }}
                />
                <span>发布</span>
              </Space>
            }
            style={{ borderRadius: token.borderRadiusLG }}
            styles={{
              header: { height: 48, minHeight: 48, padding: "0 24px" },
              body: { padding: 24 },
            }}
          >
            <Space direction="vertical" size={16} style={{ width: "100%" }}>
              {(
                [
                  { key: "requirements", label: "需求", stepIdx: 0 },
                  { key: "design", label: "设计", stepIdx: 1 },
                  { key: "develop", label: "开发", stepIdx: 2 },
                  { key: "test", label: "测试", stepIdx: 3 },
                ] as const
              ).map((item) => {
                const gate = fn.stages[item.key];
                const isPassed = gate.status === "passed";
                const isFailed = gate.status === "failed";
                return (
                  <div
                    key={item.key}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "12px 16px",
                      border: `1px solid ${token.colorBorderSecondary}`,
                      borderRadius: token.borderRadius,
                    }}
                  >
                    <Space size={10}>
                      {isPassed ? (
                        <CheckCircleFilled
                          style={{ color: token.colorSuccess }}
                        />
                      ) : isFailed ? (
                        <CloseCircleFilled
                          style={{ color: token.colorError }}
                        />
                      ) : (
                        <ClockCircleOutlined
                          style={{ color: token.colorTextTertiary }}
                        />
                      )}
                      <Text strong>{item.label}</Text>
                      <Tag
                        color={
                          isPassed ? "success" : isFailed ? "error" : "default"
                        }
                      >
                        {isPassed ? "已通过" : isFailed ? "未通过" : "待确认"}
                      </Tag>
                    </Space>
                    <Button
                      size="small"
                      type="link"
                      onClick={() => setStep(item.stepIdx, { advance: true })}
                    >
                      前往处理
                    </Button>
                  </div>
                );
              })}

              <div style={{ marginTop: 8 }}>
                <Text strong style={{ display: "block", marginBottom: 8 }}>
                  发布说明
                </Text>
                <Input.TextArea
                  rows={3}
                  maxLength={500}
                  value={publishChangelog}
                  onChange={(e) => setPublishChangelog(e.target.value)}
                  placeholder={t("playbooks.form.changelogPlaceholder")}
                />
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <Button
                  type="primary"
                  size="large"
                  icon={<CloudUploadOutlined />}
                  loading={publishMutation.isPending}
                  disabled={
                    !canWrite ||
                    !areAllPlaybookStagesPassed(fn.stages) ||
                    generating ||
                    Boolean(pendingSopDiff) ||
                    Boolean(pendingCodeDiff)
                  }
                  onClick={() => publishMutation.mutate(publishChangelog)}
                >
                  发布上线
                </Button>
              </div>
            </Space>
          </Card>
        )}
      </Space>

      {/* Playbook Settings Drawer */}
      <Drawer
        title={t("playbooks.settings.title")}
        open={settingsOpen}
        width={460}
        onClose={() => setSettingsOpen(false)}
        extra={
          <Button
            type="primary"
            loading={saveSettingsMutation.isPending}
            onClick={() => settingsForm.submit()}
          >
            {t("common.save")}
          </Button>
        }
        destroyOnHidden
      >
        <Form<SettingsFormValues>
          form={settingsForm}
          layout="vertical"
          autoComplete="off"
          onFinish={(values) => saveSettingsMutation.mutate(values)}
        >
          <Form.Item
            label={`${t("playbooks.form.icon")} & ${t("playbooks.col.name")}`}
            required
            style={{ marginBottom: 16 }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <Form.Item name="iconUrl" noStyle>
                <PlaybookIconPicker size={40} />
              </Form.Item>
              <Form.Item
                name="name"
                noStyle
                rules={[
                  { required: true, message: t("playbooks.form.nameRequired") },
                ]}
              >
                <Input
                  size="large"
                  placeholder={t("playbooks.form.namePlaceholder")}
                  maxLength={128}
                  style={{ flex: 1 }}
                />
              </Form.Item>
            </div>
          </Form.Item>
          <Form.Item label={t("playbooks.col.description")} name="description">
            <Input.TextArea rows={3} maxLength={500} />
          </Form.Item>
        </Form>
      </Drawer>

      {/* Versions History Drawer */}
      <Drawer
        title={t("playbooks.tab.versions")}
        open={versionsOpen}
        width={460}
        onClose={() => setVersionsOpen(false)}
        destroyOnHidden
      >
        <VersionTimeline
          items={fn.versions.map((v) => ({
            id: v.id,
            versionNumber: v.version ?? 0,
            changelog: v.changelog,
            createdBy: v.createdBy,
            createdAt: v.createdAt,
            isCurrent: v.id === fn.activeVersionId,
          }))}
          emptyDescription={t("playbooks.versions.empty")}
          renderActions={(item) => {
            const record = fn.versions.find((v) => v.id === item.id);
            if (!record) return null;
            const isCurrent = record.id === fn.activeVersionId;
            return (
              <>
                <Space size={12}>
                  <Button
                    type="link"
                    size="small"
                    icon={<DiffOutlined />}
                    style={{ paddingInline: 0 }}
                    onClick={() =>
                      setDiffModal({
                        title: t("playbooks.versions.diffTitle", {
                          version: record.version ?? 0,
                        }),
                        original: record.develop.code,
                        modified: code,
                        language: "typescript",
                      })
                    }
                  >
                    {t("playbooks.versions.diff")}
                  </Button>
                  {canWrite && (
                    <Button
                      type="link"
                      size="small"
                      style={{
                        paddingInline: 0,
                        color: token.colorTextSecondary,
                      }}
                      onClick={() => {
                        modal.confirm({
                          title: t("playbooks.versions.confirmRestore", {
                            version: record.version ?? 0,
                          }),
                          onOk: () =>
                            restoreDraftMutation.mutateAsync(record.id),
                        });
                      }}
                    >
                      {t("playbooks.versions.restoreDraft")}
                    </Button>
                  )}
                </Space>
                {canWrite && !isCurrent && (
                  <Button
                    type="link"
                    size="small"
                    danger
                    icon={<RollbackOutlined />}
                    style={{ paddingInline: 0 }}
                    onClick={() => {
                      modal.confirm({
                        title: t("playbooks.versions.confirmRollback", {
                          version: record.version ?? 0,
                        }),
                        okButtonProps: { danger: true },
                        onOk: () => rollbackMutation.mutateAsync(record.id),
                      });
                    }}
                  >
                    {t("playbooks.versions.rollback")}
                  </Button>
                )}
              </>
            );
          }}
        />
      </Drawer>

      {/* Publish modal */}
      <Modal
        title={t("playbooks.modal.publishTitle")}
        open={publishOpen}
        confirmLoading={publishMutation.isPending}
        onCancel={() => setPublishOpen(false)}
        onOk={() => publishForm.submit()}
        destroyOnHidden
      >
        <Form<{ changelog?: string }>
          form={publishForm}
          layout="vertical"
          autoComplete="off"
          onFinish={(values) => publishMutation.mutate(values.changelog)}
        >
          <Form.Item label={t("playbooks.versions.changelog")} name="changelog">
            <Input.TextArea
              rows={3}
              placeholder={t("playbooks.form.changelogPlaceholder")}
              maxLength={500}
            />
          </Form.Item>
        </Form>
      </Modal>

      {/* Monaco Diff Modal */}
      <Modal
        title={diffModal?.title}
        open={Boolean(diffModal)}
        width={960}
        onCancel={() => setDiffModal(null)}
        footer={null}
        destroyOnHidden
      >
        {diffModal && (
          <div
            style={{
              border: `1px solid ${token.colorBorderSecondary}`,
              borderRadius: token.borderRadius,
              overflow: "hidden",
            }}
          >
            <DiffEditor
              height="520px"
              language={diffModal.language}
              theme={monacoTheme}
              beforeMount={registerPlaycraftMonacoThemes}
              original={diffModal.original}
              modified={diffModal.modified}
              options={{
                readOnly: true,
                contextmenu: false,
                fixedOverflowWidgets: true,
                minimap: { enabled: false },
                fontFamily: CODE_FONT_FAMILY,
                fontSize: 13,
                renderSideBySide: true,
                unicodeHighlight: {
                  ambiguousCharacters: false,
                  invisibleCharacters: false,
                },
                scrollbar: { alwaysConsumeMouseWheel: false },
                automaticLayout: true,
              }}
            />
          </div>
        )}
      </Modal>
      {(step === 0 || step === 1 || step === 2) && !aiSidebarOpen && (
        <FloatButton
          icon={<AiSparkleIcon size={18} tone="gradient" />}
          tooltip={t("playbooks.sop.aiSidebarTitle")}
          aria-label={t("playbooks.sop.aiSidebarTitle")}
          onClick={() => updateAiSidebarOpen(true)}
          style={{ insetInlineEnd: 28, insetBlockEnd: 28 }}
        />
      )}
    </PageContainer>
  );
}
