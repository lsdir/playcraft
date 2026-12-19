import { theme } from "antd";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useI18n } from "../preferences/I18nContext.tsx";
import { type SopAiReference, formatSopRefRange } from "./SopAiSidebar.tsx";

export interface SopInlineComposerProps {
  references: SopAiReference[];
  pendingInsert: { ref: SopAiReference; seq: number } | null;
  disabled: boolean;
  placeholder: string;
  /** Sent user prompts in chronological order for terminal-style ↑/↓ recall */
  commandHistory?: string[];
  onFocusChange: (focused: boolean) => void;
  onContentChange: (hasContent: boolean) => void;
  onFocusReference: (refId: string) => void;
  onRemoveReference: (refId: string) => void;
  onSubmit: (serializedText: string, usedRefIds: string[]) => void;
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

function serializeComposer(
  root: HTMLElement,
  refMap: Map<string, SopAiReference>,
): { text: string; usedRefIds: string[] } {
  const usedRefIds: string[] = [];
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent ?? "").replace(/\u00A0/g, " ");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const el = node as HTMLElement;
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
  return { text: raw.replace(/^\n/, "").trim(), usedRefIds };
}

export function SopInlineComposer({
  references,
  pendingInsert,
  disabled,
  placeholder,
  commandHistory = [],
  onFocusChange,
  onContentChange,
  onFocusReference,
  onRemoveReference,
  onSubmit,
  clearSeq,
  submitSeq,
}: SopInlineComposerProps) {
  const { t } = useI18n();
  const { token } = theme.useToken();

  const editorRef = useRef<HTMLDivElement | null>(null);
  const lastRangeRef = useRef<Range | null>(null);
  const lastInsertSeqRef = useRef(0);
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
    const empty = textOnly.length === 0 && presentIds.size === 0;
    setIsEmpty(empty);
    onContentChange(!empty);
  }, [onContentChange, onRemoveReference, references]);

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
    const { text, usedRefIds } = serializeComposer(root, refMap);
    if (!text) return;
    onSubmit(text, usedRefIds);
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
        }}
        onKeyUp={saveCaretRange}
        onMouseUp={saveCaretRange}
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
