import type { PlaybookAiMention } from "@pc/shared";
import { theme } from "antd";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useI18n } from "../preferences/I18nContext.tsx";
import {
  type SopAiReference,
  formatSopRefRange,
} from "./PlaybookAiSidebar.tsx";

export interface SopInlineComposerProps {
  references: SopAiReference[];
  pendingInsert: { ref: SopAiReference; seq: number } | null;
  pendingMentionInsert?: { item: PlaybookAiMention; seq: number } | null;
  mentionPickerOpen?: boolean;
  disabled: boolean;
  placeholder: string;
  /** Sent user prompts in chronological order for terminal-style ↑/↓ recall */
  commandHistory?: string[];
  onFocusChange: (focused: boolean) => void;
  onContentChange: (hasContent: boolean) => void;
  onFocusReference: (refId: string) => void;
  onRemoveReference: (refId: string) => void;
  onMentionStateChange?: (state: { open: boolean; query: string }) => void;
  onMentionKeyDown?: (
    key: "ArrowUp" | "ArrowDown" | "Enter" | "Escape",
  ) => boolean;
  onSubmit: (
    serializedText: string,
    usedRefIds: string[],
    mentions: PlaybookAiMention[],
  ) => void;
  /** Increment to clear the composer (e.g. after sending) */
  clearSeq: number;
  /** Increment to trigger submit from external button */
  submitSeq: number;
}

function applyChipStyles(
  el: HTMLElement,
  ref: SopAiReference,
  staleLabel: string,
  colors: {
    softBg: string;
    softBorder: string;
    accent: string;
    staleBg: string;
    staleBorder: string;
    staleColor: string;
  },
) {
  const label = formatSopRefRange(ref);
  el.textContent = ref.stale ? `${label} ${staleLabel}` : label;
  el.style.display = "inline-flex";
  el.style.alignItems = "center";
  el.style.verticalAlign = "baseline";
  el.style.margin = "0 2px";
  el.style.padding = "0 6px";
  el.style.height = "20px";
  el.style.lineHeight = "18px";
  el.style.borderRadius = "4px";
  el.style.fontSize = "12px";
  el.style.fontVariantNumeric = "tabular-nums";
  el.style.cursor = "pointer";
  el.style.userSelect = "none";
  el.style.background = ref.stale ? colors.staleBg : colors.softBg;
  el.style.border = `1px solid ${ref.stale ? colors.staleBorder : colors.softBorder}`;
  el.style.color = ref.stale ? colors.staleColor : colors.accent;
  el.style.textDecoration = ref.stale ? "line-through" : "none";
}

const CONNECTOR_ICON_SVG =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/></svg>';
const PLAYBOOK_ICON_SVG =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V17h6v-.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2Z"/></svg>';
const MODEL_ICON_SVG =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';

function createMentionChipElement(
  item: PlaybookAiMention,
  colors: { text: string },
): HTMLSpanElement {
  const chip = document.createElement("span");
  chip.contentEditable = "false";
  chip.dataset.mentionJson = JSON.stringify(item);
  const iconSvg =
    item.kind === "connector"
      ? CONNECTOR_ICON_SVG
      : item.kind === "model"
        ? MODEL_ICON_SVG
        : PLAYBOOK_ICON_SVG;
  chip.innerHTML = `${iconSvg}<span></span>`;
  const labelSpan = chip.querySelector("span");
  if (labelSpan) {
    labelSpan.textContent = item.name ?? item.code;
  }
  chip.style.display = "inline-flex";
  chip.style.alignItems = "center";
  chip.style.gap = "3px";
  chip.style.verticalAlign = "baseline";
  chip.style.margin = "0 2px";
  chip.style.padding = "0";
  chip.style.fontSize = "13px";
  chip.style.fontWeight = "500";
  chip.style.userSelect = "none";
  chip.style.color = colors.text;
  return chip;
}

function getActiveMentionTrigger(root: HTMLElement): {
  node: Text;
  startOffset: number;
  endOffset: number;
  query: string;
} | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer)) return null;
  if (range.startContainer.nodeType !== Node.TEXT_NODE) return null;
  const node = range.startContainer as Text;
  const beforeCaret = (node.textContent ?? "").slice(0, range.startOffset);
  const match = beforeCaret.match(/(?:^|\s)@([^\s@]*)$/);
  if (!match) return null;
  const query = match[1] ?? "";
  const atIndex = beforeCaret.length - query.length - 1;
  return { node, startOffset: atIndex, endOffset: range.startOffset, query };
}

function serializeComposer(
  root: HTMLElement,
  refMap: Map<string, SopAiReference>,
): { text: string; usedRefIds: string[]; mentions: PlaybookAiMention[] } {
  const usedRefIds: string[] = [];
  const mentions: PlaybookAiMention[] = [];
  const seenMentions = new Set<string>();
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent ?? "").replace(/\u00A0/g, " ");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const el = node as HTMLElement;
    const mentionJson = el.dataset.mentionJson;
    if (mentionJson) {
      try {
        const parsed = JSON.parse(mentionJson) as PlaybookAiMention;
        const key = `${parsed.kind}:${parsed.id}`;
        if (!seenMentions.has(key)) {
          seenMentions.add(key);
          mentions.push(parsed);
        }
        return `@${parsed.code}`;
      } catch {
        return "";
      }
    }
    const refId = el.dataset.refId;
    if (refId) {
      const ref = refMap.get(refId);
      if (ref && !ref.stale) {
        usedRefIds.push(refId);
        return `[[ref:${formatSopRefRange(ref)}]]`;
      }
      return "";
    }
    if (el.tagName === "BR") return "\n";
    let inner = "";
    for (const child of Array.from(el.childNodes)) {
      inner += walk(child);
    }
    if (el.tagName === "DIV" || el.tagName === "P") {
      return `\n${inner}`;
    }
    return inner;
  };

  let raw = "";
  for (const child of Array.from(root.childNodes)) {
    raw += walk(child);
  }
  return { text: raw.replace(/^\n/, "").trim(), usedRefIds, mentions };
}

export function SopInlineComposer({
  references,
  pendingInsert,
  pendingMentionInsert,
  mentionPickerOpen = false,
  disabled,
  placeholder,
  commandHistory = [],
  onFocusChange,
  onContentChange,
  onFocusReference,
  onRemoveReference,
  onMentionStateChange,
  onMentionKeyDown,
  onSubmit,
  clearSeq,
  submitSeq,
}: SopInlineComposerProps) {
  const { t } = useI18n();
  const { token } = theme.useToken();

  const editorRef = useRef<HTMLDivElement | null>(null);
  const lastRangeRef = useRef<Range | null>(null);
  const lastInsertSeqRef = useRef(0);
  const lastMentionInsertSeqRef = useRef(0);
  const lastClearSeqRef = useRef(clearSeq);
  const lastSubmitSeqRef = useRef(submitSeq);
  const historyIndexRef = useRef<number>(-1);
  const historyDraftRef = useRef<string>("");
  const [isEmpty, setIsEmpty] = useState(true);

  const getChipColors = useCallback(
    () => ({
      softBg: token.colorFillTertiary,
      softBorder: token.colorBorderSecondary,
      accent: token.colorText,
      staleBg: token.colorFillQuaternary,
      staleBorder: token.colorBorderSecondary,
      staleColor: token.colorTextQuaternary,
    }),
    [
      token.colorBorderSecondary,
      token.colorFillQuaternary,
      token.colorFillTertiary,
      token.colorText,
      token.colorTextQuaternary,
    ],
  );

  const syncDomState = useCallback(() => {
    const root = editorRef.current;
    if (!root) return;
    const presentIds = new Set<string>();
    for (const el of Array.from(
      root.querySelectorAll<HTMLElement>("[data-ref-id]"),
    )) {
      const id = el.dataset.refId;
      if (id) presentIds.add(id);
    }
    // Notify parent if any reference chip was deleted via Backspace/Cut
    for (const ref of references) {
      if (!presentIds.has(ref.id)) {
        onRemoveReference(ref.id);
      }
    }
    const textOnly = (root.textContent ?? "")
      .replace(/[\u00A0\u200B]/g, "")
      .trim();
    const hasMentionChip = Boolean(root.querySelector("[data-mention-json]"));
    const empty =
      textOnly.length === 0 && presentIds.size === 0 && !hasMentionChip;
    setIsEmpty(empty);
    onContentChange(!empty);
  }, [onContentChange, onRemoveReference, references]);

  const notifyMentionState = useCallback(() => {
    if (!onMentionStateChange) return;
    const root = editorRef.current;
    if (!root) {
      onMentionStateChange({ open: false, query: "" });
      return;
    }
    const trigger = getActiveMentionTrigger(root);
    if (trigger) {
      onMentionStateChange({ open: true, query: trigger.query });
    } else {
      onMentionStateChange({ open: false, query: "" });
    }
  }, [onMentionStateChange]);

  const saveCaretRange = useCallback(() => {
    const root = editorRef.current;
    const sel = window.getSelection();
    if (!root || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (root.contains(range.commonAncestorContainer)) {
      lastRangeRef.current = range.cloneRange();
    }
  }, []);

  const triggerSubmit = useCallback(() => {
    const root = editorRef.current;
    if (!root || disabled) return;
    const refMap = new Map(references.map((r) => [r.id, r]));
    const { text, usedRefIds, mentions } = serializeComposer(root, refMap);
    if (!text && mentions.length === 0) return;
    onSubmit(text, usedRefIds, mentions);
  }, [disabled, onSubmit, references]);

  // Clear DOM when clearSeq increments
  useEffect(() => {
    if (clearSeq === lastClearSeqRef.current) return;
    lastClearSeqRef.current = clearSeq;
    const root = editorRef.current;
    if (root) {
      root.innerHTML = "";
    }
    lastRangeRef.current = null;
    historyIndexRef.current = -1;
    historyDraftRef.current = "";
    setIsEmpty(true);
    onContentChange(false);
  }, [clearSeq, onContentChange]);

  // Trigger submit when external Send button is clicked
  useEffect(() => {
    if (submitSeq === lastSubmitSeqRef.current) return;
    lastSubmitSeqRef.current = submitSeq;
    triggerSubmit();
  }, [submitSeq, triggerSubmit]);

  // Live-update chip labels & stale styling when Monaco tracked decorations move
  useEffect(() => {
    const root = editorRef.current;
    if (!root) return;
    const colors = getChipColors();
    const staleLabel = t("playbooks.sop.refStale");
    for (const ref of references) {
      const chip = root.querySelector<HTMLElement>(`[data-ref-id="${ref.id}"]`);
      if (chip) {
        applyChipStyles(chip, ref, staleLabel, colors);
      }
    }
  }, [references, getChipColors, t]);

  // Insert newly added reference chip right at the saved caret position
  useEffect(() => {
    if (!pendingInsert || pendingInsert.seq === lastInsertSeqRef.current)
      return;
    lastInsertSeqRef.current = pendingInsert.seq;
    const root = editorRef.current;
    if (!root) return;

    const { ref } = pendingInsert;
    const chip = document.createElement("span");
    chip.contentEditable = "false";
    chip.dataset.refId = ref.id;
    applyChipStyles(chip, ref, t("playbooks.sop.refStale"), getChipColors());

    const trailingSpace = document.createTextNode("\u00A0");

    root.focus();
    const sel = window.getSelection();
    let range = lastRangeRef.current;
    if (!range || !root.contains(range.commonAncestorContainer)) {
      range = document.createRange();
      range.selectNodeContents(root);
      range.collapse(false);
    }

    range.deleteContents();
    range.insertNode(trailingSpace);
    range.insertNode(chip);

    const nextRange = document.createRange();
    nextRange.setStartAfter(trailingSpace);
    nextRange.collapse(true);
    sel?.removeAllRanges();
    sel?.addRange(nextRange);
    lastRangeRef.current = nextRange.cloneRange();

    setIsEmpty(false);
    onContentChange(true);
  }, [pendingInsert, getChipColors, onContentChange, t]);

  // Insert inline @mention chip right where the user typed @<query>
  useEffect(() => {
    if (
      !pendingMentionInsert ||
      pendingMentionInsert.seq === lastMentionInsertSeqRef.current
    ) {
      return;
    }
    lastMentionInsertSeqRef.current = pendingMentionInsert.seq;
    const root = editorRef.current;
    if (!root) return;

    const chip = createMentionChipElement(pendingMentionInsert.item, {
      text: token.colorPrimary,
    });
    const trailingSpace = document.createTextNode("\u00A0");

    root.focus();
    const sel = window.getSelection();
    if (
      lastRangeRef.current &&
      root.contains(lastRangeRef.current.commonAncestorContainer)
    ) {
      sel?.removeAllRanges();
      sel?.addRange(lastRangeRef.current);
    }

    const trigger = getActiveMentionTrigger(root);
    let range: Range;
    if (trigger) {
      range = document.createRange();
      range.setStart(trigger.node, trigger.startOffset);
      range.setEnd(trigger.node, trigger.endOffset);
      range.deleteContents();
    } else if (
      lastRangeRef.current &&
      root.contains(lastRangeRef.current.commonAncestorContainer)
    ) {
      range = lastRangeRef.current.cloneRange();
      range.deleteContents();
    } else {
      range = document.createRange();
      range.selectNodeContents(root);
      range.collapse(false);
    }

    range.insertNode(trailingSpace);
    range.insertNode(chip);

    const nextRange = document.createRange();
    nextRange.setStartAfter(trailingSpace);
    nextRange.collapse(true);
    sel?.removeAllRanges();
    sel?.addRange(nextRange);
    lastRangeRef.current = nextRange.cloneRange();

    setIsEmpty(false);
    onContentChange(true);
    onMentionStateChange?.({ open: false, query: "" });
  }, [
    pendingMentionInsert,
    token.colorPrimary,
    onContentChange,
    onMentionStateChange,
  ]);

  const replaceComposerText = (text: string) => {
    const root = editorRef.current;
    if (!root) return;
    root.textContent = text;
    // Place caret at the end of the recalled prompt
    const sel = window.getSelection();
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(root);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
      lastRangeRef.current = range.cloneRange();
    }
    const empty = text.trim().length === 0;
    setIsEmpty(empty);
    onContentChange(!empty);
  };

  const isCaretOnBoundaryLine = (edge: "start" | "end"): boolean => {
    const root = editorRef.current;
    if (!root) return false;
    const text = (root.textContent ?? "").replace(/\r/g, "");
    if (!text.includes("\n")) return true;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return true;
    const range = sel.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return true;
    const probe = range.cloneRange();
    if (edge === "start") {
      probe.selectNodeContents(root);
      probe.setEnd(range.startContainer, range.startOffset);
      return !probe.toString().includes("\n");
    }
    probe.selectNodeContents(root);
    probe.setStart(range.endContainer, range.endOffset);
    return !probe.toString().includes("\n");
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;

    if (
      mentionPickerOpen &&
      onMentionKeyDown &&
      (e.key === "ArrowUp" ||
        e.key === "ArrowDown" ||
        e.key === "Enter" ||
        e.key === "Escape")
    ) {
      if (onMentionKeyDown(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }

    if (e.key === "ArrowUp" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (commandHistory.length === 0) return;
      if (!isCaretOnBoundaryLine("start")) return;
      e.preventDefault();
      if (historyIndexRef.current === -1) {
        historyDraftRef.current = editorRef.current?.textContent ?? "";
        historyIndexRef.current = commandHistory.length - 1;
      } else if (historyIndexRef.current > 0) {
        historyIndexRef.current -= 1;
      }
      replaceComposerText(commandHistory[historyIndexRef.current] ?? "");
      return;
    }

    if (e.key === "ArrowDown" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (historyIndexRef.current === -1) return;
      if (!isCaretOnBoundaryLine("end")) return;
      e.preventDefault();
      if (historyIndexRef.current < commandHistory.length - 1) {
        historyIndexRef.current += 1;
        replaceComposerText(commandHistory[historyIndexRef.current] ?? "");
      } else {
        historyIndexRef.current = -1;
        replaceComposerText(historyDraftRef.current);
      }
      return;
    }

    if (e.key !== "Enter") return;
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      document.execCommand("insertLineBreak");
      saveCaretRange();
      syncDomState();
      return;
    }
    if (!e.shiftKey) {
      e.preventDefault();
      triggerSubmit();
    }
  };

  return (
    <div style={{ position: "relative" }}>
      {isEmpty && (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            pointerEvents: "none",
            color: token.colorTextPlaceholder,
            fontSize: 13,
            lineHeight: "22px",
            userSelect: "none",
          }}
        >
          {placeholder}
        </div>
      )}
      <div
        ref={editorRef}
        role="textbox"
        aria-multiline="true"
        tabIndex={disabled ? -1 : 0}
        contentEditable={!disabled}
        suppressContentEditableWarning
        onFocus={() => onFocusChange(true)}
        onBlur={() => {
          saveCaretRange();
          onFocusChange(false);
        }}
        onInput={() => {
          historyIndexRef.current = -1;
          saveCaretRange();
          syncDomState();
          notifyMentionState();
        }}
        onKeyUp={(e) => {
          if (
            mentionPickerOpen &&
            (e.key === "ArrowUp" ||
              e.key === "ArrowDown" ||
              e.key === "Enter" ||
              e.key === "Escape")
          ) {
            return;
          }
          saveCaretRange();
          notifyMentionState();
        }}
        onMouseUp={() => {
          saveCaretRange();
          notifyMentionState();
        }}
        onKeyDown={handleKeyDown}
        onClick={(e) => {
          const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(
            "[data-ref-id]",
          );
          if (target?.dataset.refId) {
            e.preventDefault();
            onFocusReference(target.dataset.refId);
          }
        }}
        onPaste={(e) => {
          // Paste as plain text so copied HTML never pollutes the composer
          e.preventDefault();
          const plain = e.clipboardData.getData("text/plain");
          document.execCommand("insertText", false, plain);
        }}
        style={{
          minHeight: 44,
          maxHeight: 176,
          overflowY: "auto",
          outline: "none",
          fontSize: 13,
          lineHeight: "22px",
          color: token.colorText,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
        }}
      />
    </div>
  );
}
