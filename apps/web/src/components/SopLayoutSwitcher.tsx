import { theme } from "antd";
import { useState } from "react";

export type SopLayoutMode = "focus" | "left" | "right" | "both";

export interface SopLayoutSwitcherProps {
  outlineOpen: boolean;
  aiSidebarOpen: boolean;
  onChange: (next: { outlineOpen: boolean; aiSidebarOpen: boolean }) => void;
}

const LAYOUT_OPTIONS: ReadonlyArray<{
  mode: SopLayoutMode;
  outlineOpen: boolean;
  aiSidebarOpen: boolean;
  ariaLabel: string;
}> = [
  {
    mode: "focus",
    outlineOpen: false,
    aiSidebarOpen: false,
    ariaLabel: "SOP only",
  },
  {
    mode: "left",
    outlineOpen: true,
    aiSidebarOpen: false,
    ariaLabel: "Outline and SOP",
  },
  {
    mode: "right",
    outlineOpen: false,
    aiSidebarOpen: true,
    ariaLabel: "SOP and AI Assistant",
  },
  {
    mode: "both",
    outlineOpen: true,
    aiSidebarOpen: true,
    ariaLabel: "Outline, SOP and AI Assistant",
  },
];

function SopLayoutIcon({ mode }: { mode: SopLayoutMode }) {
  const showLeft = mode === "left" || mode === "both";
  const showRight = mode === "right" || mode === "both";

  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <rect
        x="1.5"
        y="2.5"
        width="13"
        height="11"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.25"
      />
      {showLeft && (
        <rect
          x="2.6"
          y="3.6"
          width="3"
          height="8.8"
          rx="0.8"
          fill="currentColor"
        />
      )}
      {showRight && (
        <rect
          x="10.4"
          y="3.6"
          width="3"
          height="8.8"
          rx="0.8"
          fill="currentColor"
        />
      )}
    </svg>
  );
}

export function SopLayoutSwitcher({
  outlineOpen,
  aiSidebarOpen,
  onChange,
}: SopLayoutSwitcherProps) {
  const { token } = theme.useToken();
  const [hoveredMode, setHoveredMode] = useState<SopLayoutMode | null>(null);

  const activeMode: SopLayoutMode =
    outlineOpen && aiSidebarOpen
      ? "both"
      : outlineOpen
        ? "left"
        : aiSidebarOpen
          ? "right"
          : "focus";

  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 2,
        padding: 2,
        borderRadius: token.borderRadius,
        background: token.colorFillAlter,
        border: `1px solid ${token.colorBorderSecondary}`,
      }}
    >
      {LAYOUT_OPTIONS.map((opt) => {
        const isActive = opt.mode === activeMode;
        const isHovered = opt.mode === hoveredMode;

        return (
          <button
            key={opt.mode}
            type="button"
            aria-label={opt.ariaLabel}
            aria-pressed={isActive}
            onMouseEnter={() => setHoveredMode(opt.mode)}
            onMouseLeave={() => setHoveredMode(null)}
            onClick={() =>
              onChange({
                outlineOpen: opt.outlineOpen,
                aiSidebarOpen: opt.aiSidebarOpen,
              })
            }
            style={{
              width: 26,
              height: 24,
              padding: 0,
              border: "none",
              borderRadius: token.borderRadiusSM,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              background: isActive
                ? token.colorBgContainer
                : isHovered
                  ? token.colorFillSecondary
                  : "transparent",
              color: isActive
                ? token.colorPrimary
                : isHovered
                  ? token.colorText
                  : token.colorTextTertiary,
              boxShadow: isActive ? token.boxShadowTertiary : "none",
              transform: isHovered && !isActive ? "scale(1.06)" : "scale(1)",
              transition:
                "background-color 0.15s ease, color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease",
            }}
          >
            <SopLayoutIcon mode={opt.mode} />
          </button>
        );
      })}
    </div>
  );
}
