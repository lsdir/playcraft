export interface AiAccentTokens {
  accent: string;
  gradient: string;
  softBg: string;
  softBorder: string;
  focusOutline: string;
}

const AI_ACCENT_PALETTE: Record<"light" | "dark", AiAccentTokens> = {
  light: {
    accent: "#7C3AED",
    gradient: "linear-gradient(135deg, #3B82F6 0%, #7C3AED 55%, #A855F7 100%)",
    softBg:
      "linear-gradient(135deg, rgba(59, 130, 246, 0.11) 0%, rgba(139, 92, 246, 0.16) 100%)",
    softBorder: "rgba(124, 58, 237, 0.30)",
    focusOutline: "rgba(124, 58, 237, 0.18)",
  },
  dark: {
    accent: "#A78BFA",
    gradient: "linear-gradient(135deg, #60A5FA 0%, #8B5CF6 55%, #C084FC 100%)",
    softBg:
      "linear-gradient(135deg, rgba(96, 165, 250, 0.18) 0%, rgba(168, 85, 247, 0.24) 100%)",
    softBorder: "rgba(167, 139, 250, 0.40)",
    focusOutline: "rgba(167, 139, 250, 0.24)",
  },
};

export function getAiAccentTokens(mode: "light" | "dark"): AiAccentTokens {
  return AI_ACCENT_PALETTE[mode];
}
