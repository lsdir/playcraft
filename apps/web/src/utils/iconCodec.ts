export const DEFAULT_EMOJI_BG = "#EFF6FF";

export function parseEmojiIcon(
  iconUrl?: string | null,
): { emoji: string; bg: string } | null {
  if (!iconUrl || !iconUrl.startsWith("emoji:")) return null;
  const body = iconUrl.slice("emoji:".length);
  const sepIdx = body.lastIndexOf("|");
  if (sepIdx < 0) {
    return { emoji: body, bg: DEFAULT_EMOJI_BG };
  }
  return {
    emoji: body.slice(0, sepIdx),
    bg: body.slice(sepIdx + 1) || DEFAULT_EMOJI_BG,
  };
}

export function encodeEmojiIcon(emoji: string, bg: string): string {
  return `emoji:${emoji}|${bg}`;
}
