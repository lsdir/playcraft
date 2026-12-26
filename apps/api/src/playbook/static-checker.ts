import type { StaticCheckIssue, StaticCheckResult } from "@pc/shared";
import ts from "typescript";

const ALLOWED_NODE_BUILTINS = new Set([
  "node:assert",
  "node:assert/strict",
  "node:buffer",
  "node:crypto",
  "node:path",
  "node:querystring",
  "node:stream",
  "node:string_decoder",
  "node:timers",
  "node:timers/promises",
  "node:url",
  "node:util",
  "node:zlib",
]);

const FORBIDDEN_NETWORK_GLOBALS = new Set([
  "fetch",
  "WebSocket",
  "XMLHttpRequest",
  "EventSource",
]);

function positionOf(
  sourceFile: ts.SourceFile,
  pos: number,
): { line: number; column: number } {
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(pos);
  return { line: line + 1, column: character + 1 };
}

function isExportedModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  return Boolean(
    ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword),
  );
}

function isAsyncModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  return Boolean(
    ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword),
  );
}

export function checkPlaybookSourceCode(
  sourceCode: string,
  inputSchema?: Record<string, unknown>,
  outputSchema?: Record<string, unknown>,
): StaticCheckResult {
  const issues: StaticCheckIssue[] = [];
  const sourceFile = ts.createSourceFile(
    "playbook.ts",
    sourceCode,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );

  // 1. Syntax diagnostics
  const parseDiagnostics = (
    sourceFile as ts.SourceFile & { parseDiagnostics?: ts.Diagnostic[] }
  ).parseDiagnostics;
  if (parseDiagnostics && parseDiagnostics.length > 0) {
    for (const diag of parseDiagnostics) {
      const pos =
        diag.start !== undefined
          ? positionOf(sourceFile, diag.start)
          : undefined;
      issues.push({
        severity: "error",
        line: pos?.line,
        column: pos?.column,
        rule: "ts-syntax",
        message: ts.flattenDiagnosticMessageText(diag.messageText, "\n"),
      });
    }
  }

  let hasExecuteExport = false;

  const checkImportSpecifier = (node: ts.Node, specifier: string) => {
    if (!ALLOWED_NODE_BUILTINS.has(specifier)) {
      const pos = positionOf(sourceFile, node.getStart(sourceFile));
      issues.push({
        severity: "error",
        line: pos.line,
        column: pos.column,
        rule: "import-whitelist",
        message: `不允许导入 "${specifier}"，仅支持安全的 node:* 内置模块`,
      });
    }
  };

  const visit = (node: ts.Node) => {
    // Static imports
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      checkImportSpecifier(node.moduleSpecifier, node.moduleSpecifier.text);
    }

    // Re-exports from external modules
    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      checkImportSpecifier(node.moduleSpecifier, node.moduleSpecifier.text);
    }

    // Dynamic import()
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const firstArg = node.arguments[0];
      if (firstArg && ts.isStringLiteral(firstArg)) {
        checkImportSpecifier(firstArg, firstArg.text);
      } else {
        const pos = positionOf(sourceFile, node.getStart(sourceFile));
        issues.push({
          severity: "error",
          line: pos.line,
          column: pos.column,
          rule: "dynamic-import",
          message: "禁止使用动态非字面量 import()",
        });
      }
    }

    // Disallow eval / new Function
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "eval"
    ) {
      const pos = positionOf(sourceFile, node.getStart(sourceFile));
      issues.push({
        severity: "error",
        line: pos.line,
        column: pos.column,
        rule: "no-eval",
        message: "禁止使用 eval()",
      });
    }
    if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "Function"
    ) {
      const pos = positionOf(sourceFile, node.getStart(sourceFile));
      issues.push({
        severity: "error",
        line: pos.line,
        column: pos.column,
        rule: "no-eval",
        message: "禁止使用 new Function()",
      });
    }

    // Disallow direct network access outside connectors
    const pushNetworkError = (message: string) => {
      const pos = positionOf(sourceFile, node.getStart(sourceFile));
      issues.push({
        severity: "error",
        line: pos.line,
        column: pos.column,
        rule: "no-direct-network",
        message,
      });
    };
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      FORBIDDEN_NETWORK_GLOBALS.has(node.expression.text)
    ) {
      pushNetworkError(
        `禁止直接调用 ${node.expression.text}()，请通过连接器访问外部资源`,
      );
    }
    if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      FORBIDDEN_NETWORK_GLOBALS.has(node.expression.text)
    ) {
      pushNetworkError(
        `禁止直接构造 ${node.expression.text}，请通过连接器访问外部资源`,
      );
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "globalThis" &&
      FORBIDDEN_NETWORK_GLOBALS.has(node.name.text)
    ) {
      pushNetworkError(`禁止通过 globalThis.${node.name.text} 直接访问网络`);
    }
    if (
      ts.isElementAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "globalThis"
    ) {
      pushNetworkError("禁止通过 globalThis[...] 动态访问全局对象");
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "process" &&
      node.name.text === "getBuiltinModule"
    ) {
      pushNetworkError("禁止调用 process.getBuiltinModule() 绕过模块白名单");
    }

    // Node.js 24 erasable TypeScript subset checks
    if (ts.isEnumDeclaration(node)) {
      const pos = positionOf(sourceFile, node.getStart(sourceFile));
      issues.push({
        severity: "error",
        line: pos.line,
        column: pos.column,
        rule: "erasable-ts",
        message: "Node.js 24 原生可擦除 TypeScript 子集不支持 enum",
      });
    }
    if (ts.isModuleDeclaration(node)) {
      const pos = positionOf(sourceFile, node.getStart(sourceFile));
      issues.push({
        severity: "error",
        line: pos.line,
        column: pos.column,
        rule: "erasable-ts",
        message: "Node.js 24 原生可擦除 TypeScript 子集不支持 namespace",
      });
    }
    if (
      ts.isParameter(node) &&
      ts.canHaveModifiers(node) &&
      ts
        .getModifiers(node)
        ?.some((m) =>
          [
            ts.SyntaxKind.PublicKeyword,
            ts.SyntaxKind.PrivateKeyword,
            ts.SyntaxKind.ProtectedKeyword,
            ts.SyntaxKind.ReadonlyKeyword,
          ].includes(m.kind),
        )
    ) {
      const pos = positionOf(sourceFile, node.getStart(sourceFile));
      issues.push({
        severity: "error",
        line: pos.line,
        column: pos.column,
        rule: "erasable-ts",
        message: "Node.js 24 原生可擦除 TypeScript 子集不支持构造函数参数属性",
      });
    }

    // Check required execute entrypoint
    if (
      ts.isFunctionDeclaration(node) &&
      node.name?.text === "execute" &&
      isExportedModifier(node)
    ) {
      if (isAsyncModifier(node)) {
        hasExecuteExport = true;
      } else {
        const pos = positionOf(sourceFile, node.getStart(sourceFile));
        issues.push({
          severity: "error",
          line: pos.line,
          column: pos.column,
          rule: "entry-signature",
          message: "execute 入口必须声明为 export async function execute(...)",
        });
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  if (!hasExecuteExport) {
    issues.push({
      severity: "error",
      rule: "entry-missing",
      message: "缺少必需的入口函数：export async function execute(input, ctx)",
    });
  }

  if (inputSchema && inputSchema.type !== "object") {
    issues.push({
      severity: "warning",
      rule: "schema-root",
      message: '建议将输入 Schema 根节点 type 设为 "object"',
    });
  }
  if (outputSchema && outputSchema.type !== "object") {
    issues.push({
      severity: "warning",
      rule: "schema-root",
      message: '建议将输出 Schema 根节点 type 设为 "object"',
    });
  }

  return {
    ok: !issues.some((item) => item.severity === "error"),
    issues,
  };
}
