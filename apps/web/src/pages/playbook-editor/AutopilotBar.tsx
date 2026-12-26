import {
  CheckCircleFilled,
  ClockCircleOutlined,
  CloseCircleFilled,
  LoadingOutlined,
  ToolOutlined,
} from "@ant-design/icons";
import type { AutopilotStageKey, AutopilotStageState } from "@pc/shared";
import { Button, Checkbox, Space, Tag, Typography, theme } from "antd";

const { Text } = Typography;

export const SOP_STARTER_EXAMPLES: readonly {
  readonly key: string;
  readonly label: string;
  readonly sop: string;
}[] = [
  {
    key: "order-summary",
    label: "订单金额按分类统计",
    sop: `## 1. 目标
输入一组订单记录，过滤掉已取消的订单，按商品分类统计总金额和订单数量，并按总金额从高到低排序输出。

## 2. 输入说明
- orders（必填，array）：订单列表，每项包含 orderId（string）、category（string）、amount（number）、status（string，可能值 paid/pending/cancelled）

## 3. 处理步骤
1. 过滤掉 status === "cancelled" 的订单。
2. 按 category 分组累加 amount 与订单数量 count。
3. 每个分类的 totalAmount 四舍五入保留 2 位小数。
4. 结果按 totalAmount 降序排序。

## 4. 边界与异常处理
- orders 为空或全部已取消时，返回 summary: []、grandTotal: 0、totalOrders: 0。

## 5. 输出预期
- summary（array）：每项包含 category、totalAmount、count
- grandTotal（number）：有效订单总金额（保留 2 位小数）
- totalOrders（number）：有效订单总数`,
  },
  {
    key: "keyword-dedup",
    label: "文本关键词清洗与去重",
    sop: `## 1. 目标
将用户传入的标签/关键词字符串按逗号或空格拆分，去除首尾空白、统一转为小写、去重并统计数量。

## 2. 输入说明
- text（必填，string）：原始关键词文本，可能包含中英文逗号、空格或换行分隔。

## 3. 处理步骤
1. 使用正则按逗号、中文逗号、空白字符拆分 text。
2. 对每个词 trim 并转为小写，过滤空字符串。
3. 按首次出现顺序去重。

## 4. 边界与异常处理
- 输入为空或仅包含分隔符时，返回 keywords: []、count: 0。

## 5. 输出预期
- keywords（array of string）：清洗去重后的关键词数组
- count（number）：有效关键词个数`,
  },
  {
    key: "todo-priority",
    label: "待办事项按优先级分组",
    sop: `## 1. 目标
输入待办事项列表，过滤已完成项，按优先级（high / medium / low）分组返回未完成任务标题。

## 2. 输入说明
- items（必填，array）：待办列表，每项包含 title（string）、priority（string：high/medium/low）、done（boolean）。

## 3. 处理步骤
1. 过滤出 done === false 的未完成事项。
2. 按 priority 分组收集 title 字符串数组。
3. 确保输出中 high、medium、low 三个键始终存在。

## 4. 边界与异常处理
- 列表为空或全部已完成时，三个分组均返回空数组，pendingCount 返回 0。

## 5. 输出预期
- high（array of string）：高优先级未完成标题
- medium（array of string）：中优先级未完成标题
- low（array of string）：低优先级未完成标题
- pendingCount（number）：未完成总数`,
  },
];

export interface AutopilotBarProps {
  readonly stages: AutopilotStageState[];
  readonly logs: string[];
  readonly running: boolean;
  readonly elapsedSec: number;
  readonly lastDurationSec: number | null;
  readonly hasSop: boolean;
  readonly inputFieldCount: number;
  readonly outputFieldCount: number;
  readonly testCaseCount: number;
  readonly hasCode: boolean;
  readonly preserveSchema: boolean;
  readonly preserveTests: boolean;
  readonly onPreserveSchemaChange: (next: boolean) => void;
  readonly onPreserveTestsChange: (next: boolean) => void;
  readonly onSelectExample?: (sop: string) => void;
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
  elapsedSec,
  lastDurationSec,
  hasSop,
  inputFieldCount,
  outputFieldCount,
  testCaseCount,
  hasCode,
  preserveSchema,
  preserveTests,
  onPreserveSchemaChange,
  onPreserveTestsChange,
  onSelectExample,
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

      {!hasSop && !running && onSelectExample && (
        <Space size={8} wrap align="center">
          <Text type="secondary" style={{ fontSize: 12 }}>
            快速示例：
          </Text>
          {SOP_STARTER_EXAMPLES.map((ex) => (
            <Button
              key={ex.key}
              size="small"
              onClick={() => onSelectExample(ex.sop)}
            >
              {ex.label}
            </Button>
          ))}
        </Space>
      )}

      {(running || lastDurationSec !== null) && (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {running
            ? `自动构建中 · 已耗时 ${elapsedSec}s`
            : `最近构建耗时 ${lastDurationSec}s`}
        </Text>
      )}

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
