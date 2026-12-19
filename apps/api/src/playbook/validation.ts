import {
  PLAYBOOK_STATUSES,
  type PlaybookIcon,
  type PlaybookStatus,
  type PlaybookTestCase,
} from "@pc/shared";
import { AppError } from "../errors.ts";

export const PLAYBOOK_CODE_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;
export const MAX_PLAYBOOK_NAME_LENGTH = 128;
export const MAX_PLAYBOOK_DESCRIPTION_LENGTH = 500;
export const MAX_PLAYBOOK_CHANGELOG_LENGTH = 500;
export const DEFAULT_PAGE = 1;
export const DEFAULT_PAGE_SIZE = 12;
export const MAX_PAGE_SIZE = 100;

export const DEFAULT_PLAYBOOK_SOP = "";

export const DEFAULT_PLAYBOOK_CODE = "";

export const DEFAULT_PLAYBOOK_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {},
  additionalProperties: false,
};

export function validatePlaybookCode(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new AppError(400, "INVALID_PLAYBOOK_CODE", "请输入唯一标识");
  }
  const normalized = raw.trim().toLowerCase();
  if (!PLAYBOOK_CODE_PATTERN.test(normalized)) {
    throw new AppError(
      400,
      "INVALID_PLAYBOOK_CODE",
      "需为 2-64 位小写字母、数字或连字符，且以字母或数字开头",
    );
  }
  return normalized;
}

export function validatePlaybookName(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new AppError(400, "INVALID_PLAYBOOK_NAME", "请输入名称");
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_PLAYBOOK_NAME_LENGTH) {
    throw new AppError(
      400,
      "INVALID_PLAYBOOK_NAME",
      `名称长度需在 1-${MAX_PLAYBOOK_NAME_LENGTH} 个字符之间`,
    );
  }
  return trimmed;
}

export function validatePlaybookDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") {
    throw new AppError(400, "INVALID_INPUT", "描述必须是字符串");
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_PLAYBOOK_DESCRIPTION_LENGTH) {
    throw new AppError(
      400,
      "INVALID_INPUT",
      `描述长度不能超过 ${MAX_PLAYBOOK_DESCRIPTION_LENGTH} 个字符`,
    );
  }
  return trimmed;
}

export function validatePlaybookIcon(
  rawIcon: unknown,
  rawIconUrl?: unknown,
): PlaybookIcon | null {
  if (rawIcon !== undefined) {
    if (rawIcon === null) return null;
    if (typeof rawIcon !== "object" || Array.isArray(rawIcon)) {
      throw new AppError(400, "INVALID_INPUT", "非法的图标格式");
    }
    const obj = rawIcon as Record<string, unknown>;
    if (obj.type === "emoji" && typeof obj.value === "string") {
      const value = obj.value.trim();
      const bg =
        typeof obj.bg === "string" && obj.bg.trim() ? obj.bg.trim() : "#E6F4FF";
      if (!value || value.length > 16 || bg.length > 32) {
        throw new AppError(400, "INVALID_INPUT", "非法的 Emoji 图标配置");
      }
      return { type: "emoji", value, bg };
    }
    if (obj.type === "image" && typeof obj.key === "string") {
      const key = obj.key.trim();
      if (!key || key.length > 512) {
        throw new AppError(400, "INVALID_INPUT", "非法的图片图标键");
      }
      return { type: "image", key };
    }
    throw new AppError(400, "INVALID_INPUT", "不支持的图标类型");
  }

  // Accept legacy encoded emoji strings or image keys during transition
  if (rawIconUrl === undefined || rawIconUrl === null || rawIconUrl === "") {
    return null;
  }
  if (typeof rawIconUrl !== "string") {
    throw new AppError(400, "INVALID_INPUT", "非法的图标格式");
  }
  const trimmed = rawIconUrl.trim();
  if (trimmed.startsWith("emoji:")) {
    const body = trimmed.slice("emoji:".length);
    const sepIdx = body.lastIndexOf("|");
    if (sepIdx < 0) {
      return { type: "emoji", value: body, bg: "#E6F4FF" };
    }
    return {
      type: "emoji",
      value: body.slice(0, sepIdx),
      bg: body.slice(sepIdx + 1) || "#E6F4FF",
    };
  }
  if (trimmed.length > 512) {
    throw new AppError(400, "INVALID_INPUT", "图标标识过长");
  }
  return { type: "image", key: trimmed };
}

export function validateJsonObject(
  raw: unknown,
  errorCode: string,
  label: string,
): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError(400, errorCode, `${label}必须是合法的 JSON 对象`);
  }
  return raw as Record<string, unknown>;
}

export function validateTestCases(raw: unknown): PlaybookTestCase[] {
  if (!Array.isArray(raw)) {
    throw new AppError(400, "INVALID_INPUT", "测试用例必须是数组");
  }
  return raw.map((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new AppError(400, "INVALID_INPUT", `第 ${idx + 1} 条测试用例非法`);
    }
    const obj = item as Record<string, unknown>;
    const id =
      typeof obj.id === "string" && obj.id.trim()
        ? obj.id.trim()
        : `tc-${Date.now()}-${idx}`;
    const name =
      typeof obj.name === "string" ? obj.name.slice(0, 128) : `用例 ${idx + 1}`;
    const input = validateJsonObject(obj.input, "INVALID_INPUT", "用例输入");
    const expectedOutput = validateJsonObject(
      obj.expectedOutput,
      "INVALID_INPUT",
      "期望输出",
    );
    return { id, name, input, expectedOutput };
  });
}

export function parseStatusFilter(raw: unknown): PlaybookStatus | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (
    typeof raw === "string" &&
    (PLAYBOOK_STATUSES as readonly string[]).includes(raw)
  ) {
    return raw as PlaybookStatus;
  }
  throw new AppError(400, "INVALID_PLAYBOOK_STATUS", "非法的剧本状态筛选值");
}

export function normalizePagination(
  rawPage: unknown,
  rawPageSize: unknown,
): { page: number; pageSize: number } {
  const parsedPage = Number(rawPage);
  const parsedPageSize = Number(rawPageSize);
  const page =
    Number.isInteger(parsedPage) && parsedPage >= 1 ? parsedPage : DEFAULT_PAGE;
  const pageSize =
    Number.isInteger(parsedPageSize) && parsedPageSize >= 1
      ? Math.min(MAX_PAGE_SIZE, parsedPageSize)
      : DEFAULT_PAGE_SIZE;
  return { page, pageSize };
}
