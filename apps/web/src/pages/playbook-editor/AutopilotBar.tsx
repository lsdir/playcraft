import {
  CheckCircleFilled,
  ClockCircleOutlined,
  CloseCircleFilled,
  LoadingOutlined,
  ToolOutlined,
} from "@ant-design/icons";
import type { AutopilotStageKey, AutopilotStageState } from "@pc/shared";
import { Checkbox, Space, Tag, Typography, theme } from "antd";

const { Text } = Typography;

export interface AutopilotBarProps {
  readonly stages: AutopilotStageState[];
  readonly logs: string[];
  readonly running: boolean;
  readonly hasSop: boolean;
  readonly inputFieldCount: number;
  readonly outputFieldCount: number;
  readonly testCaseCount: number;
  readonly hasCode: boolean;
  readonly preserveSchema: boolean;
  readonly preserveTests: boolean;
  readonly onPreserveSchemaChange: (next: boolean) => void;
  readonly onPreserveTestsChange: (next: boolean) => void;
  readonly onInspectStage: (key: AutopilotStageKey) => void;
}

const STAGE_LABELS: Record<AutopilotStageKey, string> = {
  sop_check: "流程说明",
  schema: "参数定义",
  tests: "测试用例",
  code: "执行代码",
  verify: "沙箱验证",
};

const STAGE_ORDER: AutopilotStageKey[] = [
  "sop_check",
  "schema",
  "tests",
  "code",
  "verify",
];

function statusTagColor(status: AutopilotStageState["status"]): string {
  switch (status) {
    case "passed":
      return "success";
    case "running":
      return "processing";
    case "repairing":
      return "warning";
    case "failed":
      return "error";
    default:
      return "default";
  }
}

function statusIcon(status: AutopilotStageState["status"]) {
  switch (status) {
    case "passed":
      return <CheckCircleFilled />;
    case "running":
      return <LoadingOutlined spin />;
    case "repairing":
      return <ToolOutlined spin />;
    case "failed":
      return <CloseCircleFilled />;
    default:
      return <ClockCircleOutlined />;
  }
}

export function AutopilotBar({
  stages,
  logs,
  running,
  hasSop,
  inputFieldCount,
  outputFieldCount,
  testCaseCount,
  hasCode,
  preserveSchema,
  preserveTests,
  onPreserveSchemaChange,
  onPreserveTestsChange,
  onInspectStage,
}: AutopilotBarProps) {
  const { token } = theme.useToken();

  const stageMap = new Map<AutopilotStageKey, AutopilotStageState>(
    stages.map((s) => [s.key, s]),
  );

  const fallbackStage = (key: AutopilotStageKey): AutopilotStageState => {
    switch (key) {
      case "sop_check":
        return {
          key,
          status: hasSop ? "passed" : "pending",
          attempts: 0,
          detail: hasSop ? "已填写" : "待填写",
        };
      case "schema":
        return {
          key,
          status:
            inputFieldCount > 0 || outputFieldCount > 0 ? "passed" : "pending",
          attempts: 0,
          detail:
            inputFieldCount > 0 || outputFieldCount > 0
              ? `${inputFieldCount} 输入 / ${outputFieldCount} 输出`
              : "自动提取",
        };
      case "tests":
        return {
          key,
          status: testCaseCount > 0 ? "passed" : "pending",
          attempts: 0,
          detail: testCaseCount > 0 ? `${testCaseCount} 条用例` : "自动生成",
        };
      case "code":
        return {
          key,
          status: hasCode ? "passed" : "pending",
          attempts: 0,
          detail: hasCode ? "已生成" : "自动生成",
        };
      case "verify":
        return {
          key,
          status: "pending",
          attempts: 0,
          detail: "自动校验与修复",
        };
    }
  };

  return (
    <Space direction="vertical" size={10} style={{ width: "100%" }}>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 8,
          alignItems: "center",
        }}
      >
        {STAGE_ORDER.map((key) => {
          const item = stageMap.get(key) ?? fallbackStage(key);
          const clickable = key !== "sop_check" && !running;
          return (
            <button
              key={key}
              type="button"
              disabled={!clickable}
              onClick={() => clickable && onInspectStage(key)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "6px 10px",
                borderRadius: token.borderRadius,
                border: `1px solid ${token.colorBorderSecondary}`,
                background: token.colorBgContainer,
                cursor: clickable ? "pointer" : "default",
                transition: "border-color 0.2s ease",
              }}
            >
              <Tag
                color={statusTagColor(item.status)}
                icon={statusIcon(item.status)}
                style={{ marginInlineEnd: 0 }}
              >
                {STAGE_LABELS[key]}
              </Tag>
              {item.detail && (
                <Text
                  type="secondary"
                  style={{
                    fontSize: 12,
                    maxWidth: 200,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {item.detail}
                </Text>
              )}
            </button>
          );
        })}
      </div>

      {(inputFieldCount > 0 || outputFieldCount > 0 || testCaseCount > 0) && (
        <Space size={16} wrap>
          {(inputFieldCount > 0 || outputFieldCount > 0) && (
            <Checkbox
              checked={preserveSchema}
              disabled={running}
              onChange={(e) => onPreserveSchemaChange(e.target.checked)}
            >
              <Text type="secondary" style={{ fontSize: 12 }}>
                复用已有参数定义
              </Text>
            </Checkbox>
          )}
          {testCaseCount > 0 && (
            <Checkbox
              checked={preserveTests}
              disabled={running}
              onChange={(e) => onPreserveTestsChange(e.target.checked)}
            >
              <Text type="secondary" style={{ fontSize: 12 }}>
                复用已有测试用例
              </Text>
            </Checkbox>
          )}
        </Space>
      )}

      {logs.length > 0 && (
        <div
          style={{
            borderTop: `1px solid ${token.colorBorderSecondary}`,
            paddingTop: 8,
            maxHeight: 112,
            overflowY: "auto",
            fontSize: 12,
            lineHeight: 1.6,
            color: token.colorTextSecondary,
          }}
        >
          {logs.slice(-6).map((line, idx) => (
            <div key={`${idx}-${line.slice(0, 24)}`}>
              {line.replace(/^\s*-\s*/, "").replace(/\*\*/g, "")}
            </div>
          ))}
        </div>
      )}
    </Space>
  );
}
