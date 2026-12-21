import type { OnMount } from "@monaco-editor/react";
import type { PlaybookStatus } from "@pc/shared";

export const STEP_KEYS = ["sop", "schema", "tests", "code"] as const;

export type PlaybookEditorMode = "express" | "pro";
export const EDITOR_MODE_STORAGE_KEY = "pc:playbook:editor-mode";

export function readStoredEditorMode(): PlaybookEditorMode {
  try {
    const raw = window.localStorage.getItem(EDITOR_MODE_STORAGE_KEY);
    if (raw === "express" || raw === "pro") return raw;
  } catch {
    // ignore storage errors
  }
  return "express";
}

export function saveStoredEditorMode(mode: PlaybookEditorMode): void {
  try {
    window.localStorage.setItem(EDITOR_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

export function countSchemaProperties(raw: string): number {
  const parsed = parseJsonObject(raw);
  const props = parsed?.properties;
  if (!props || typeof props !== "object" || Array.isArray(props)) return 0;
  return Object.keys(props).length;
}

export function StepsFlowIcon({
  size = 14,
  color,
}: {
  size?: number;
  color?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      style={{ display: "block", color }}
    >
      <circle cx="2.75" cy="8" r="1.75" fill="currentColor" />
      <circle cx="8" cy="8" r="1.75" fill="currentColor" />
      <circle
        cx="13.25"
        cy="8"
        r="1.65"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M4.5 8h1.75M9.75 8h1.85"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export const OUTLINE_OPEN_STORAGE_KEY = "pc:sop:outline-open:v2";
export const AI_SIDEBAR_OPEN_STORAGE_KEY = "pc:sop:ai-open";
export const OUTLINE_WIDTH_STORAGE_KEY = "pc:sop:outline-width";
export const AI_WIDTH_STORAGE_KEY = "pc:sop:ai-width";
export const DEFAULT_OUTLINE_WIDTH = 224;
export const DEFAULT_AI_WIDTH = 348;
export const MIN_OUTLINE_WIDTH = 160;
export const MAX_OUTLINE_WIDTH = 380;
export const MIN_AI_WIDTH = 280;
export const MAX_AI_WIDTH = 560;
export const MIN_SOP_CENTER_WIDTH = 340;
export const PANEL_TRANSITION =
  "width 0.24s cubic-bezier(0.22, 1, 0.36, 1), margin 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease, transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)";

export function readStoredBool(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export function readStoredWidth(
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  try {
    const raw = Number(window.localStorage.getItem(key));
    if (Number.isFinite(raw) && raw >= min && raw <= max) {
      return Math.round(raw);
    }
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export const STATUS_TAG_COLOR: Record<PlaybookStatus, string> = {
  draft: "default",
  published: "success",
  disabled: "error",
};

export interface DiffModalState {
  title: string;
  original: string;
  modified: string;
  language: "typescript" | "json";
}

export interface PendingSopDiff {
  original: string;
  modified: string;
}

export interface FloatingSelectionAction {
  top: number;
  left: number;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  text: string;
}

export type MonacoCodeEditor = Parameters<OnMount>[0];

export interface SettingsFormValues {
  name: string;
  description?: string;
  iconUrl?: string | null;
}

export function parseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export function isSchemaEmpty(text: string): boolean {
  const parsed = parseJsonObject(text);
  if (!parsed) return false;
  const props = parsed.properties;
  return (
    !props ||
    typeof props !== "object" ||
    Array.isArray(props) ||
    Object.keys(props as Record<string, unknown>).length === 0
  );
}
