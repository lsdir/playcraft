import { EyeOutlined } from "@ant-design/icons";
import { Avatar, type AvatarProps, Image, Tooltip, theme } from "antd";
import { useState } from "react";

const AVATAR_PALETTE = [
  "#1677ff",
  "#13c2c2",
  "#52c41a",
  "#722ed1",
  "#eb2f96",
  "#fa8c16",
  "#2f54eb",
  "#08979c",
] as const;

const MAX_AVATAR_LABEL_LENGTH = 6;

export function getAvatarLabel(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  if (trimmed.length <= MAX_AVATAR_LABEL_LENGTH) {
    return trimmed;
  }
  return trimmed.slice(0, MAX_AVATAR_LABEL_LENGTH);
}

export function getAvatarColor(name: string): string {
  const normalized = name.trim() || "?";
  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length] ?? AVATAR_PALETTE[0];
}

export interface UserAvatarProps {
  src?: string | null;
  name: string;
  size?: AvatarProps["size"];
  previewable?: boolean;
  previewLabel?: string;
}

export function UserAvatar({
  src,
  name,
  size = "default",
  previewable = false,
  previewLabel,
}: UserAvatarProps) {
  const { token } = theme.useToken();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [hovered, setHovered] = useState(false);

  const imageSrc = src?.trim() || undefined;

  if (!imageSrc) {
    return (
      <Avatar
        size={size}
        gap={4}
        style={{
          backgroundColor: getAvatarColor(name),
          color: token.colorTextLightSolid,
          verticalAlign: "middle",
          flexShrink: 0,
          userSelect: "none",
        }}
      >
        {getAvatarLabel(name)}
      </Avatar>
    );
  }

  const avatarNode = (
    <Avatar
      size={size}
      src={imageSrc}
      alt={name}
      style={{ verticalAlign: "middle", flexShrink: 0 }}
    />
  );

  if (!previewable) {
    return avatarNode;
  }

  const showOverlay = typeof size === "number" && size >= 48;
  const trigger = (
    <button
      type="button"
      aria-label={previewLabel ?? name}
      onClick={() => setPreviewOpen(true)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 0,
        border: "none",
        borderRadius: "50%",
        background: "transparent",
        cursor: "pointer",
        lineHeight: 1,
        overflow: "hidden",
      }}
    >
      {avatarNode}
      {showOverlay && (
        <span
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: token.colorBgMask,
            color: token.colorTextLightSolid,
            fontSize: Math.max(16, Math.round(size * 0.24)),
            opacity: hovered ? 1 : 0,
            transition: "opacity 0.2s ease",
            pointerEvents: "none",
          }}
        >
          <EyeOutlined />
        </span>
      )}
    </button>
  );

  return (
    <>
      {previewLabel ? (
        <Tooltip title={previewLabel}>{trigger}</Tooltip>
      ) : (
        trigger
      )}
      <Image
        src={imageSrc}
        alt={name}
        style={{ display: "none" }}
        preview={{
          visible: previewOpen,
          onVisibleChange: (visible) => setPreviewOpen(visible),
        }}
      />
    </>
  );
}
