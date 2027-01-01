import { Spin, Typography, theme } from "antd";
import { useThemeMode } from "../preferences/ThemeContext.tsx";

const { Text } = Typography;

export interface CardLoadingOverlayProps {
  readonly label?: string;
}

export function CardLoadingOverlay({
  label = "生成中…",
}: CardLoadingOverlayProps) {
  const { mode } = useThemeMode();
  const { token } = theme.useToken();

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 20,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 12,
        background: `color-mix(in srgb, ${token.colorBgContainer} ${mode === "dark" ? "72%" : "78%"}, transparent)`,
        backdropFilter: "blur(2px)",
        borderRadius: token.borderRadiusLG,
      }}
    >
      <Spin size="large" />
      <Text strong style={{ fontSize: 14 }}>
        {label}
      </Text>
    </div>
  );
}
