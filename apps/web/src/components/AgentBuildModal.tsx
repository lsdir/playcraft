import {
  ArrowLeftOutlined,
  CheckOutlined,
  FileAddOutlined,
} from "@ant-design/icons";
import type {
  AgentBuildJobDetail,
  AgentBuildTargetType,
  ClarifyAnswerItem,
  ClarifyQuestion,
  ClarifyRoundRecord,
} from "@pc/shared";
import {
  App as AntdApp,
  Button,
  Form,
  Input,
  Modal,
  Space,
  Spin,
  Typography,
  theme,
} from "antd";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import {
  clarifyAgentBuild,
  retryAgentBuildJob,
  startConnectorAgentBuild,
  startPlaybookAgentBuild,
} from "../api/agentBuild.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { useI18n } from "../preferences/I18nContext.tsx";
import { useThemeMode } from "../preferences/ThemeContext.tsx";
import { getAiAccentTokens } from "../utils/aiTheme.ts";
import { AiSparkleIcon } from "./AiSparkleIcon.tsx";
import { PlaybookIconPicker, parseEmojiIcon } from "./PlaybookIconPicker.tsx";

const { Text, Paragraph } = Typography;
const MAX_CLARIFY_ROUNDS = 3;
const EXTRA_QUESTION_ID = "__extra__";

export interface AgentBuildBaseFormValues {
  name: string;
  code: string;
  description?: string;
  iconUrl?: string | null;
}

export interface AgentBuildModalProps {
  readonly open: boolean;
  readonly entityType: AgentBuildTargetType;
  readonly title: string;
  readonly nameLabel: string;
  readonly namePlaceholder: string;
  readonly codeLabel: string;
  readonly codePlaceholder: string;
  readonly codePattern: RegExp;
  readonly codePatternMessage: string;
  readonly descriptionLabel: string;
  readonly descriptionPlaceholder: string;
  readonly fallbackIcon?: ReactNode;
  readonly blankSubmitting?: boolean;
  readonly retryJob?: AgentBuildJobDetail | null;
  readonly onCancel: () => void;
  readonly onBlankCreate: (values: AgentBuildBaseFormValues) => Promise<void>;
  readonly onBuildStarted: (targetId: string, job: AgentBuildJobDetail) => void;
}

interface QuestionAnswerDraft {
  selectedOptions: string[];
  text: string;
  skipped: boolean;
  wasSkipped?: boolean;
}

interface ClarifyStepEntry {
  round: number;
  questions: ClarifyQuestion[];
  reasoning?: string;
  answers: Record<string, QuestionAnswerDraft>;
}

function initAnswerDrafts(
  qs: ClarifyQuestion[],
): Record<string, QuestionAnswerDraft> {
  const next: Record<string, QuestionAnswerDraft> = {};
  for (const q of qs) {
    next[q.id] = { selectedOptions: [], text: "", skipped: false };
  }
  return next;
}

function buildRetryEntry(job: AgentBuildJobDetail): {
  entry: ClarifyStepEntry;
  extraText: string;
} {
  const seen = new Set<string>();
  const questions: ClarifyQuestion[] = [];
  const answers: Record<string, QuestionAnswerDraft> = {};
  let extraText = "";

  for (const roundRec of job.clarifications) {
    for (const ans of roundRec.answers) {
      if (ans.questionId === EXTRA_QUESTION_ID) {
        if (ans.text?.trim()) extraText = ans.text.trim();
        continue;
      }
      if (!seen.has(ans.questionId)) {
        seen.add(ans.questionId);
        const origQ = roundRec.questions.find((q) => q.id === ans.questionId);
        questions.push(
          origQ ?? {
            id: ans.questionId,
            question: ans.question,
            type: "text",
          },
        );
      }
      const wasSkipped = Boolean(ans.skipped);
      answers[ans.questionId] = {
        selectedOptions: ans.selectedOptions ? [...ans.selectedOptions] : [],
        text: ans.text ?? "",
        // Restore previously skipped questions as editable on retry
        skipped: false,
        wasSkipped,
      };
    }
  }

  return {
    entry: {
      round: 1,
      questions,
      answers,
    },
    extraText,
  };
}

function stepToRecord(entry: ClarifyStepEntry): ClarifyRoundRecord {
  const items: ClarifyAnswerItem[] = entry.questions.map((q) => {
    const draft = entry.answers[q.id] ?? {
      selectedOptions: [],
      text: "",
      skipped: false,
    };
    if (draft.skipped) {
      return { questionId: q.id, question: q.question, skipped: true };
    }
    return {
      questionId: q.id,
      question: q.question,
      ...(draft.selectedOptions.length > 0
        ? { selectedOptions: draft.selectedOptions }
        : {}),
      ...(draft.text.trim() ? { text: draft.text.trim() } : {}),
      skipped:
        draft.selectedOptions.length === 0 && draft.text.trim().length === 0,
    };
  });
  return {
    round: entry.round,
    questions: entry.questions,
    answers: items,
  };
}

function appendExtraInfo(
  records: ClarifyRoundRecord[],
  extraText: string,
  extraLabel: string,
): ClarifyRoundRecord[] {
  const trimmed = extraText.trim();
  if (!trimmed) return records;
  const extraRound: ClarifyRoundRecord = {
    round: records.length + 1,
    questions: [{ id: EXTRA_QUESTION_ID, question: extraLabel, type: "text" }],
    answers: [
      {
        questionId: EXTRA_QUESTION_ID,
        question: extraLabel,
        text: trimmed,
        skipped: false,
      },
    ],
  };
  return [...records, extraRound];
}

export function AgentBuildModal({
  open,
  entityType,
  title,
  nameLabel,
  namePlaceholder,
  codeLabel,
  codePlaceholder,
  codePattern,
  codePatternMessage,
  descriptionLabel,
  descriptionPlaceholder,
  fallbackIcon,
  blankSubmitting = false,
  retryJob = null,
  onCancel,
  onBlankCreate,
  onBuildStarted,
}: AgentBuildModalProps) {
  const { t } = useI18n();
  const { mode } = useThemeMode();
  const { token } = theme.useToken();
  const { message } = AntdApp.useApp();
  const aiTokens = getAiAccentTokens(mode);
  const [form] = Form.useForm<AgentBuildBaseFormValues>();

  const isRetry = Boolean(retryJob);
  const [phase, setPhase] = useState<"form" | "clarify">("form");
  const [baseValues, setBaseValues] = useState<AgentBuildBaseFormValues | null>(
    null,
  );
  const [steps, setSteps] = useState<ClarifyStepEntry[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  const [extraText, setExtraText] = useState("");
  const [aiLoading, setAiLoading] = useState(false);

  useEffect(() => {
    if (!open) {
      setPhase("form");
      setBaseValues(null);
      setSteps([]);
      setStepIndex(0);
      setExtraText("");
      setAiLoading(false);
      return;
    }
    if (retryJob) {
      const { entry, extraText: prevExtra } = buildRetryEntry(retryJob);
      setSteps([entry]);
      setStepIndex(0);
      setExtraText(prevExtra);
      setPhase("clarify");
    } else {
      setPhase("form");
      setSteps([]);
      setStepIndex(0);
      setExtraText("");
    }
  }, [open, retryJob]);

  const currentStep = steps[stepIndex] ?? null;

  const triggerStartBuild = async (
    values: AgentBuildBaseFormValues,
    clarifications: ClarifyRoundRecord[],
  ) => {
    setAiLoading(true);
    try {
      const finalClarifications = appendExtraInfo(
        clarifications,
        extraText,
        t("agentBuild.modal.extraLabel"),
      );
      const payload = {
        name: values.name.trim(),
        code: values.code.trim(),
        description: values.description?.trim() || "",
        iconUrl: values.iconUrl ?? null,
        clarifications: finalClarifications,
      };
      if (entityType === "playbook") {
        const res = await startPlaybookAgentBuild(payload);
        form.resetFields();
        onBuildStarted(res.playbook.id, res.job);
      } else {
        const iconUrl = values.iconUrl ?? null;
        const parsedEmoji = iconUrl ? parseEmojiIcon(iconUrl) : null;
        const icon = iconUrl
          ? parsedEmoji
            ? ({
                type: "emoji",
                value: parsedEmoji.emoji,
                bg: parsedEmoji.bg,
              } as const)
            : ({ type: "image", key: iconUrl } as const)
          : null;
        const res = await startConnectorAgentBuild({
          ...payload,
          icon,
        });
        form.resetFields();
        onBuildStarted(res.connector.id, res.job);
      }
      message.success(t("agentBuild.toast.started"));
    } catch (error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.msg.saveFailed"),
      );
    } finally {
      setAiLoading(false);
    }
  };

  const runClarifyRound = async (
    values: AgentBuildBaseFormValues,
    nextRound: number,
    historyRecords: ClarifyRoundRecord[],
    nextStepsPrefix: ClarifyStepEntry[],
  ) => {
    setAiLoading(true);
    try {
      const res = await clarifyAgentBuild(entityType, {
        name: values.name.trim(),
        code: values.code.trim(),
        description: values.description?.trim() || "",
        history: appendExtraInfo(
          historyRecords,
          extraText,
          t("agentBuild.modal.extraLabel"),
        ),
        round: nextRound,
      });
      if (res.ready || res.questions.length === 0) {
        await triggerStartBuild(values, historyRecords);
        return;
      }
      const nextQuestions = res.questions.slice(0, 3);
      const nextEntry: ClarifyStepEntry = {
        round: nextRound + 1,
        questions: nextQuestions,
        reasoning: res.reasoning,
        answers: initAnswerDrafts(nextQuestions),
      };
      setBaseValues(values);
      setSteps([...nextStepsPrefix, nextEntry]);
      setStepIndex(nextStepsPrefix.length);
      setPhase("clarify");
    } catch (error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.msg.saveFailed"),
      );
    } finally {
      setAiLoading(false);
    }
  };

  const handleBlankClick = async () => {
    const values = await form.validateFields();
    await onBlankCreate(values);
  };

  const handleSmartBuildClick = async () => {
    const values = await form.validateFields();
    await runClarifyRound(values, 0, [], []);
  };

  const handleRetrySubmit = async () => {
    if (!retryJob || !currentStep) return;
    setAiLoading(true);
    try {
      const records =
        currentStep.questions.length > 0 ? [stepToRecord(currentStep)] : [];
      const finalClarifications = appendExtraInfo(
        records,
        extraText,
        t("agentBuild.modal.extraLabel"),
      );
      const next = await retryAgentBuildJob(retryJob.id, {
        clarifications: finalClarifications,
      });
      onBuildStarted(next.targetId, next);
      message.success(t("agentBuild.toast.restarted"));
    } catch (error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.msg.saveFailed"),
      );
    } finally {
      setAiLoading(false);
    }
  };

  const handleSubmitStep = async () => {
    if (isRetry) {
      await handleRetrySubmit();
      return;
    }
    if (!baseValues || !currentStep) return;
    const activePrefix = steps.slice(0, stepIndex + 1);
    const historyRecords = activePrefix.map(stepToRecord);
    if (currentStep.round >= MAX_CLARIFY_ROUNDS) {
      await triggerStartBuild(baseValues, historyRecords);
      return;
    }
    await runClarifyRound(
      baseValues,
      currentStep.round,
      historyRecords,
      activePrefix,
    );
  };

  const handleStepBack = () => {
    if (isRetry) {
      onCancel();
      return;
    }
    if (stepIndex > 0) {
      setStepIndex(stepIndex - 1);
    } else {
      setPhase("form");
    }
  };

  const updateCurrentAnswer = (
    questionId: string,
    updater: (prev: QuestionAnswerDraft) => QuestionAnswerDraft,
  ) => {
    setSteps((prev) =>
      prev.map((entry, idx) => {
        if (idx !== stepIndex) return entry;
        const curr = entry.answers[questionId] ?? {
          selectedOptions: [],
          text: "",
          skipped: false,
        };
        return {
          ...entry,
          answers: {
            ...entry.answers,
            [questionId]: updater(curr),
          },
        };
      }),
    );
  };

  const toggleOption = (q: ClarifyQuestion, optionValue: string) => {
    updateCurrentAnswer(q.id, (curr) => {
      if (q.type === "single") {
        const exists = curr.selectedOptions.includes(optionValue);
        return {
          ...curr,
          skipped: false,
          selectedOptions: exists ? [] : [optionValue],
        };
      }
      const next = curr.selectedOptions.includes(optionValue)
        ? curr.selectedOptions.filter((v) => v !== optionValue)
        : [...curr.selectedOptions, optionValue];
      return {
        ...curr,
        skipped: false,
        selectedOptions: next,
      };
    });
  };

  const aiButtonStyle = {
    background: aiTokens.gradient,
    border: "none",
    color: token.colorTextLightSolid,
    boxShadow: "none",
  };

  return (
    <Modal
      open={open}
      title={
        phase === "form" ? (
          title
        ) : (
          <Space size={8}>
            <span style={{ color: aiTokens.accent, display: "inline-flex" }}>
              <AiSparkleIcon size={16} />
            </span>
            <span>
              {isRetry
                ? t("agentBuild.modal.retryTitle")
                : t("agentBuild.modal.clarifyTitle")}
            </span>
          </Space>
        )
      }
      width={phase === "form" ? 560 : 620}
      destroyOnClose
      maskClosable={!aiLoading && phase === "form"}
      onCancel={() => {
        if (!aiLoading) onCancel();
      }}
      footer={
        phase === "form" ? (
          <Space size={8}>
            <Button
              icon={<FileAddOutlined />}
              loading={blankSubmitting}
              disabled={aiLoading}
              onClick={() => void handleBlankClick()}
            >
              {t("agentBuild.action.blankCreate")}
            </Button>
            <Button
              type="primary"
              icon={<AiSparkleIcon size={14} tone="current" />}
              loading={aiLoading}
              disabled={blankSubmitting}
              style={aiButtonStyle}
              onClick={() => void handleSmartBuildClick()}
            >
              {t("agentBuild.action.smartBuild")}
            </Button>
          </Space>
        ) : (
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              width: "100%",
            }}
          >
            <Button
              type="text"
              icon={<ArrowLeftOutlined />}
              disabled={aiLoading}
              onClick={handleStepBack}
            >
              {isRetry
                ? t("agentBuild.action.cancel")
                : t("agentBuild.action.back")}
            </Button>
            <Button
              type="primary"
              icon={<AiSparkleIcon size={14} tone="current" />}
              loading={aiLoading}
              style={aiButtonStyle}
              onClick={() => void handleSubmitStep()}
            >
              {isRetry
                ? t("agentBuild.action.rebuild")
                : t("agentBuild.action.continue")}
            </Button>
          </div>
        )
      }
    >
      {phase === "form" ? (
        <Spin spinning={aiLoading} tip={t("agentBuild.modal.analyzing")}>
          <Form
            form={form}
            layout="vertical"
            requiredMark={false}
            style={{ marginTop: 12 }}
          >
            <Form.Item label={nameLabel} style={{ marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <Form.Item name="iconUrl" noStyle>
                  <PlaybookIconPicker size={40} fallbackIcon={fallbackIcon} />
                </Form.Item>
                <Form.Item
                  name="name"
                  noStyle
                  rules={[
                    {
                      required: true,
                      message: t("agentBuild.modal.nameRequired", {
                        label: nameLabel,
                      }),
                    },
                  ]}
                >
                  <Input
                    size="large"
                    maxLength={128}
                    placeholder={namePlaceholder}
                    style={{ flex: 1 }}
                  />
                </Form.Item>
              </div>
            </Form.Item>
            <Form.Item
              name="code"
              label={codeLabel}
              rules={[
                {
                  required: true,
                  message: t("agentBuild.modal.nameRequired", {
                    label: codeLabel,
                  }),
                },
                { pattern: codePattern, message: codePatternMessage },
              ]}
            >
              <Input maxLength={64} placeholder={codePlaceholder} />
            </Form.Item>
            <Form.Item
              name="description"
              label={descriptionLabel}
              style={{ marginBottom: 0 }}
            >
              <Input.TextArea
                rows={3}
                maxLength={500}
                placeholder={descriptionPlaceholder}
              />
            </Form.Item>
          </Form>
        </Spin>
      ) : (
        <Spin spinning={aiLoading} tip={t("agentBuild.modal.processing")}>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              marginTop: 4,
            }}
          >
            {!isRetry && currentStep?.reasoning && (
              <Paragraph
                type="secondary"
                style={{ margin: "0 0 12px", fontSize: 13 }}
              >
                {currentStep.reasoning}
              </Paragraph>
            )}
            {currentStep?.questions.map((q, index) => {
              const draft = currentStep.answers[q.id] ?? {
                selectedOptions: [],
                text: "",
                skipped: false,
              };
              const isMulti = q.type === "multi";
              return (
                <div
                  key={q.id}
                  style={{
                    padding: index === 0 ? "4px 0 16px" : "16px 0",
                    borderTop:
                      index === 0
                        ? "none"
                        : `1px solid ${token.colorBorderSecondary}`,
                    opacity: draft.skipped ? 0.5 : 1,
                    transition: "opacity 0.16s ease",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 12,
                      marginBottom: draft.skipped ? 0 : 10,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        minWidth: 0,
                        flexWrap: "wrap",
                      }}
                    >
                      <Text
                        strong
                        style={{
                          fontSize: 14,
                          lineHeight: 1.45,
                          color: token.colorText,
                        }}
                      >
                        {q.question}
                      </Text>
                      {isMulti && (
                        <Text
                          type="secondary"
                          style={{ fontSize: 12, flexShrink: 0 }}
                        >
                          {t("agentBuild.modal.multiSelect")}
                        </Text>
                      )}
                      {isRetry && draft.wasSkipped && !draft.skipped && (
                        <span
                          style={{
                            fontSize: 11.5,
                            color: aiTokens.accent,
                            background: aiTokens.softBg,
                            border: `1px solid ${aiTokens.softBorder}`,
                            padding: "1px 6px",
                            borderRadius: 5,
                            flexShrink: 0,
                          }}
                        >
                          {t("agentBuild.modal.prevSkipped")}
                        </span>
                      )}
                    </div>
                    <Button
                      type="text"
                      size="small"
                      style={{
                        color: draft.skipped
                          ? aiTokens.accent
                          : token.colorTextTertiary,
                        flexShrink: 0,
                        paddingInline: 6,
                      }}
                      onClick={() =>
                        updateCurrentAnswer(q.id, (curr) => ({
                          ...curr,
                          skipped: !curr.skipped,
                        }))
                      }
                    >
                      {draft.skipped
                        ? t("agentBuild.action.restore")
                        : t("agentBuild.action.skip")}
                    </Button>
                  </div>

                  {!draft.skipped && (
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      {q.options && q.options.length > 0 && (
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: 6,
                          }}
                        >
                          {q.options.map((opt) => {
                            const selected = draft.selectedOptions.includes(
                              opt.value,
                            );
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => toggleOption(q, opt.value)}
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 10,
                                  width: "100%",
                                  textAlign: "left",
                                  padding: "9px 12px",
                                  borderRadius: token.borderRadius,
                                  border: `1px solid ${
                                    selected
                                      ? aiTokens.softBorder
                                      : token.colorBorderSecondary
                                  }`,
                                  background: selected
                                    ? aiTokens.softBg
                                    : token.colorFillQuaternary,
                                  color: selected
                                    ? token.colorText
                                    : token.colorTextSecondary,
                                  cursor: "pointer",
                                  transition: "all 0.14s ease",
                                  fontSize: 13,
                                  lineHeight: 1.4,
                                  fontFamily: "inherit",
                                }}
                              >
                                <span
                                  aria-hidden="true"
                                  style={{
                                    width: 16,
                                    height: 16,
                                    flexShrink: 0,
                                    borderRadius: isMulti ? 4 : "50%",
                                    border: `1.5px solid ${
                                      selected
                                        ? aiTokens.accent
                                        : token.colorBorder
                                    }`,
                                    background: selected
                                      ? aiTokens.accent
                                      : "transparent",
                                    color: token.colorTextLightSolid,
                                    display: "inline-flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    fontSize: 10,
                                    transition: "all 0.14s ease",
                                  }}
                                >
                                  {selected ? <CheckOutlined /> : null}
                                </span>
                                <span
                                  style={{
                                    flex: 1,
                                    fontWeight: selected ? 500 : 400,
                                  }}
                                >
                                  {opt.label}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <Input
                        value={draft.text}
                        placeholder={
                          q.placeholder ??
                          t("agentBuild.modal.otherPlaceholder")
                        }
                        variant="filled"
                        style={{
                          marginTop: q.options && q.options.length > 0 ? 2 : 0,
                          borderRadius: token.borderRadius,
                        }}
                        onChange={(e) =>
                          updateCurrentAnswer(q.id, (curr) => ({
                            ...curr,
                            text: e.target.value,
                          }))
                        }
                      />
                    </div>
                  )}
                </div>
              );
            })}

            <div
              style={{
                marginTop: 6,
                paddingTop: 14,
                borderTop: `1px solid ${token.colorBorderSecondary}`,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  marginBottom: 6,
                }}
              >
                <Text strong style={{ fontSize: 13 }}>
                  {t("agentBuild.modal.extraLabel")}
                </Text>
                <Text type="secondary" style={{ fontSize: 11.5 }}>
                  {t("agentBuild.modal.optional")}
                </Text>
              </div>
              <Input.TextArea
                value={extraText}
                rows={3}
                variant="filled"
                placeholder={t("agentBuild.modal.extraPlaceholder")}
                style={{ borderRadius: token.borderRadius }}
                onChange={(e) => setExtraText(e.target.value)}
              />
            </div>
          </div>
        </Spin>
      )}
    </Modal>
  );
}
