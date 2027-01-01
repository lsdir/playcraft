import { describe, expect, it } from "vitest";
import { applySearchReplaceEdits } from "./ai-assistant-helpers.ts";

describe("applySearchReplaceEdits", () => {
  it("applies a unique search/replace edit cleanly", () => {
    const source =
      "export async function execute(input: { n: number }) {\n  return { value: input.n };\n}\n";
    const result = applySearchReplaceEdits(source, [
      {
        search: "  return { value: input.n };",
        replace: "  return { value: input.n * 2 };",
      },
    ]);
    expect(result).toEqual({
      ok: true,
      appliedCount: 1,
      content:
        "export async function execute(input: { n: number }) {\n  return { value: input.n * 2 };\n}\n",
    });
  });

  it("normalizes CRLF line endings before matching", () => {
    const source = "line1\r\nline2\r\nline3\r\n";
    const result = applySearchReplaceEdits(source, [
      { search: "line1\nline2", replace: "line1\nupdated" },
    ]);
    expect(result).toEqual({
      ok: true,
      appliedCount: 1,
      content: "line1\nupdated\nline3\n",
    });
  });

  it("applies multiple edits sequentially in order", () => {
    const source = "## 1. 目标\n旧目标\n\n## 2. 输入说明\n旧输入\n";
    const result = applySearchReplaceEdits(source, [
      { search: "旧目标", replace: "新目标" },
      { search: "旧输入", replace: "新输入" },
    ]);
    expect(result).toEqual({
      ok: true,
      appliedCount: 2,
      content: "## 1. 目标\n新目标\n\n## 2. 输入说明\n新输入\n",
    });
  });

  it("fails loudly when search snippet is missing without partial mutation", () => {
    const source = "const a = 1;\nconst b = 2;\n";
    const result = applySearchReplaceEdits(source, [
      { search: "const a = 1;", replace: "const a = 10;" },
      { search: "const c = 3;", replace: "const c = 30;" },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failedIndex).toBe(1);
      expect(result.error).toContain("未在当前内容中找到");
    }
  });

  it("fails loudly when search snippet matches multiple locations", () => {
    const source = "return null;\nconst x = 1;\nreturn null;\n";
    const result = applySearchReplaceEdits(source, [
      { search: "return null;", replace: "return {};" },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failedIndex).toBe(0);
      expect(result.error).toContain("匹配到多处");
    }
  });

  it("rejects empty edits list and empty search text", () => {
    expect(applySearchReplaceEdits("abc", []).ok).toBe(false);
    expect(
      applySearchReplaceEdits("abc", [{ search: "", replace: "x" }]).ok,
    ).toBe(false);
  });
});
