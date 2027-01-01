import type { Monaco } from "@monaco-editor/react";

export const PLAYCRAFT_LIGHT_THEME = "playcraft-light";
export const PLAYCRAFT_DARK_THEME = "playcraft-dark";

export const SOP_PROSE_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

export const CODE_FONT_FAMILY =
  'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", "Noto Mono", monospace';

export const MONACO_GUTTER_OPTIONS = {
  lineNumbers: "on" as const,
  lineNumbersMinChars: 3,
  glyphMargin: false,
  folding: false,
  lineDecorationsWidth: 16,
};

export const EDITOR_SURFACE = {
  light: {
    canvas: "#ffffff",
    gutter: "#fafafa",
    gutterBorder: "#e5e7eb",
    lineHighlight: "#f5f7fa",
    lineNumber: "#94a3b8",
    lineNumberActive: "#334155",
  },
  dark: {
    canvas: "#141619",
    gutter: "#101215",
    gutterBorder: "#26292e",
    lineHighlight: "#1c2026",
    lineNumber: "#64748b",
    lineNumberActive: "#cbd5e1",
  },
} as const;

const MONACO_FIX_CSS = [
  ".workbench-hover-container, .monaco-hover.workbench-hover { display: none !important; pointer-events: none !important; }",
  ".monaco-editor .find-widget .button { box-sizing: content-box !important; }",
  ".monaco-editor .find-widget .button.toggle, .monaco-editor .find-widget .codicon-find-selection { box-sizing: border-box !important; }",
  ".monaco-editor .find-widget .button:focus, .monaco-editor .find-widget .button:focus-visible { outline: none !important; box-shadow: none !important; }",
  `.monaco-editor.vs .margin { box-shadow: inset -12px 0 0 0 ${EDITOR_SURFACE.light.canvas}, inset -13px 0 0 0 ${EDITOR_SURFACE.light.gutterBorder}; }`,
  `.monaco-editor.vs-dark .margin { box-shadow: inset -12px 0 0 0 ${EDITOR_SURFACE.dark.canvas}, inset -13px 0 0 0 ${EDITOR_SURFACE.dark.gutterBorder}; }`,
].join("\n");

function ensureMonacoHoverFix(): void {
  if (typeof document === "undefined") return;
  let style = document.querySelector<HTMLStyleElement>(
    "style[data-pc-monaco-fix]",
  );
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("data-pc-monaco-fix", "true");
    document.head.appendChild(style);
  }
  style.textContent = MONACO_FIX_CSS;
}

ensureMonacoHoverFix();

const PLAYBOOK_CONTEXT_DTS = `declare interface PlaybookContext {
  readonly tenantId: string;
  readonly invocationId: string;
  readonly signal: AbortSignal;
  variable(appCode: string): {
    get(key: string): string | undefined;
    getAll(): Readonly<Record<string, string>>;
  };
  log(level: "info" | "warn" | "error", message: string, data?: unknown): void;
}
`;

let registeredPlaycraftGlobals = false;

function ensurePlaycraftMonacoGlobals(monaco: Monaco): void {
  if (registeredPlaycraftGlobals) return;
  registeredPlaycraftGlobals = true;
  monaco.languages.typescript.typescriptDefaults.addExtraLib(
    PLAYBOOK_CONTEXT_DTS,
    "ts:filename/playcraft-context.d.ts",
  );
}

export function registerPlaycraftMonacoThemes(monaco: Monaco): void {
  ensureMonacoHoverFix();
  ensurePlaycraftMonacoGlobals(monaco);
  monaco.editor.defineTheme(PLAYCRAFT_LIGHT_THEME, {
    base: "vs",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": EDITOR_SURFACE.light.canvas,
      "editorGutter.background": EDITOR_SURFACE.light.gutter,
      "editor.lineHighlightBackground": EDITOR_SURFACE.light.lineHighlight,
      "editor.lineHighlightBorder": "#00000000",
      "editorLineNumber.foreground": EDITOR_SURFACE.light.lineNumber,
      "editorLineNumber.activeForeground":
        EDITOR_SURFACE.light.lineNumberActive,
    },
  });

  monaco.editor.defineTheme(PLAYCRAFT_DARK_THEME, {
    base: "vs-dark",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": EDITOR_SURFACE.dark.canvas,
      "editorGutter.background": EDITOR_SURFACE.dark.gutter,
      "editor.lineHighlightBackground": EDITOR_SURFACE.dark.lineHighlight,
      "editor.lineHighlightBorder": "#00000000",
      "editorLineNumber.foreground": EDITOR_SURFACE.dark.lineNumber,
      "editorLineNumber.activeForeground": EDITOR_SURFACE.dark.lineNumberActive,
    },
  });
}

export function getPlaycraftMonacoTheme(mode: "light" | "dark"): string {
  return mode === "dark" ? PLAYCRAFT_DARK_THEME : PLAYCRAFT_LIGHT_THEME;
}
