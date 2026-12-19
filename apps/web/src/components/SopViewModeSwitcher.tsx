import { theme } from "antd";
import { useState } from "react";

export type SopViewMode = "edit" | "split" | "preview";

export interface SopViewModeSwitcherProps {
  value: SopViewMode;
  onChange: (next: SopViewMode) => void;
}

const VIEW_OPTIONS: ReadonlyArray<{
  mode: SopViewMode;
  ariaLabel: string;
}> = [
  { mode: "edit", ariaLabel: "Edit Markdown" },
  { mode: "split", ariaLabel: "Split Edit and Preview" },
  { mode: "preview", ariaLabel: "Preview Markdown" },
];

function SopViewModeIcon({ mode }: { mode: SopViewMode }) {
  if (mode === "edit") {
    // Clean source/edit lines icon
    return (
      <svg
        width="15"
        height="15"
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        focusable="false"
      >
        <path
          d="M11.3 2.4L13.6 4.7L5.6 12.7L2.6 13.4L3.3 10.4L11.3 2.4Z"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <path
          d="M9.6 4.1L11.9 6.4"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (mode === "split") {
    // VS Code side-by-side split editor + preview icon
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
        <line
          x1="8"
          y1="2.8"
          x2="8"
          y2="13.2"
          stroke="currentColor"
          strokeWidth="1.2"
        />
        <path
          d="M3.4 5.5H6.2M3.4 8H6.2M3.4 10.5H5.4"
          stroke="currentColor"
          strokeWidth="1.15"
          strokeLinecap="round"
        />
        <rect
          x="9.6"
          y="5"
          width="3.2"
          height="2.2"
          rx="0.6"
          fill="currentColor"
          opacity="0.85"
        />
        <path
          d="M9.6 9.3H12.8M9.6 11H12"
          stroke="currentColor"
          strokeWidth="1.1"
          strokeLinecap="round"
          opacity="0.85"
        />
      </svg>
    );
  }

  // Clean eye / rendered preview icon
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M1.6 8C2.9 5.2 5.2 3.7 8 3.7C10.8 3.7 13.1 5.2 14.4 8C13.1 10.8 10.8 12.3 8 12.3C5.2 12.3 2.9 10.8 1.6 8Z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}

export function SopViewModeSwitcher({
  value,
  onChange,
}: SopViewModeSwitcherProps) {
  const { token } = theme.useToken();
  const [hoveredMode, setHoveredMode] = useState<SopViewMode | null>(null);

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
      {VIEW_OPTIONS.map((opt) => {
        const isActive = opt.mode === value;
        const isHovered = opt.mode === hoveredMode;

        return (
          <button
            key={opt.mode}
            type="button"
            aria-label={opt.ariaLabel}
            aria-pressed={isActive}
            onMouseEnter={() => setHoveredMode(opt.mode)}
            onMouseLeave={() => setHoveredMode(null)}
            onClick={() => onChange(opt.mode)}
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
            <SopViewModeIcon mode={opt.mode} />
          </button>
        );
      })}
    </div>
  );
}
