import { useId } from "react";

export interface AiSparkleIconProps {
  size?: string | number;
  /** "gradient" fills with luminous blue-violet gradient; "current" inherits text color */
  tone?: "gradient" | "current";
}

export function AiSparkleIcon({
  size = "1em",
  tone = "gradient",
}: AiSparkleIconProps) {
  const gradId = useId();
  const fill = tone === "gradient" ? `url(#${gradId})` : "currentColor";

  return (
    <span role="img" aria-hidden="true" className="anticon">
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill={fill}
        aria-hidden="true"
        focusable="false"
      >
        {tone === "gradient" && (
          <defs>
            <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#3B82F6" />
              <stop offset="55%" stopColor="#7C3AED" />
              <stop offset="100%" stopColor="#C084FC" />
            </linearGradient>
          </defs>
        )}
        <path d="M10.5 2.5L12.6 8.4L18.5 10.5L12.6 12.6L10.5 18.5L8.4 12.6L2.5 10.5L8.4 8.4L10.5 2.5Z" />
        <path d="M18.5 14.5L19.5 17.5L22.5 18.5L19.5 19.5L18.5 22.5L17.5 19.5L14.5 18.5L17.5 17.5L18.5 14.5Z" />
      </svg>
    </span>
  );
}
