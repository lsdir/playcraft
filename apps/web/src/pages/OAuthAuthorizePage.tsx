import { CheckCircleOutlined, SafetyOutlined } from "@ant-design/icons";
import {
  OAUTH_ALLOWED_PERMISSIONS,
  OAUTH_CLI_CLIENT_ID,
  OAUTH_DEFAULT_CLI_PERMISSIONS,
  type PermissionCode,
} from "@pc/shared";
import { useMutation } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Card,
  Divider,
  Result,
  Select,
  Space,
  Tag,
  Typography,
  theme,
} from "antd";
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { authorizeOAuthClient } from "../api/oauth.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { PreferenceControls } from "../components/PreferenceControls.tsx";
import { UserAvatar } from "../components/UserAvatar.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import type { MessageKey } from "../preferences/messages.ts";

const { Title, Text } = Typography;

const ALLOWED_PERMISSION_SET: ReadonlySet<string> = new Set(
  OAUTH_ALLOWED_PERMISSIONS,
);

function parseRequestedPermissions(rawScope: string | null): PermissionCode[] {
  if (!rawScope?.trim()) return [...OAUTH_DEFAULT_CLI_PERMISSIONS];
  const parsed: PermissionCode[] = [];
  const seen = new Set<string>();
  for (const part of rawScope.trim().split(/\s+/)) {
    if (ALLOWED_PERMISSION_SET.has(part) && !seen.has(part)) {
      seen.add(part);
      parsed.push(part as PermissionCode);
    }
  }
  return parsed.length > 0 ? parsed : [...OAUTH_DEFAULT_CLI_PERMISSIONS];
}

function isSafeLoopbackCallback(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") &&
      parsed.pathname === "/callback" &&
      Boolean(parsed.port)
    );
  } catch {
    return false;
  }
}

export function OAuthAuthorizePage() {
  const { user } = useAuth();
  const { t } = useI18n();
  const { token } = theme.useToken();
  const { message } = AntdApp.useApp();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const clientId = (searchParams.get("client_id") ?? "").trim();
  const redirectUri = (searchParams.get("redirect_uri") ?? "").trim();
  const state = (searchParams.get("state") ?? "").trim();
  const codeChallenge = (searchParams.get("code_challenge") ?? "").trim();
  const codeChallengeMethod = (
    searchParams.get("code_challenge_method") ?? ""
  ).trim();
  const deviceLabel = (searchParams.get("device_label") ?? "").trim();

  const requestedPermissions = useMemo(
    () => parseRequestedPermissions(searchParams.get("scope")),
    [searchParams],
  );

  const activeTenants = useMemo(
    () => (user?.tenants ?? []).filter((item) => item.status === "active"),
    [user?.tenants],
  );

  const [selectedTenantId, setSelectedTenantId] = useState<string>(
    () => user?.currentTenant?.id ?? activeTenants[0]?.id ?? "",
  );

  const resolvedTenantId = activeTenants.some(
    (item) => item.id === selectedTenantId,
  )
    ? selectedTenantId
    : (activeTenants[0]?.id ?? "");

  const isValidRequest =
    clientId === OAUTH_CLI_CLIENT_ID &&
    isSafeLoopbackCallback(redirectUri) &&
    codeChallengeMethod === "S256" &&
    codeChallenge.length >= 43;

  const approveMutation = useMutation({
    mutationFn: () =>
      authorizeOAuthClient({
        clientId,
        redirectUri,
        state: state || undefined,
        codeChallenge,
        codeChallengeMethod: "S256",
        tenantId: resolvedTenantId,
        permissions: requestedPermissions,
        deviceLabel: deviceLabel || undefined,
      }),
    onSuccess(res) {
      window.location.assign(res.redirectUrl);
    },
    onError(error) {
      message.error(resolveApiErrorMessage(error, t, "oauth.authorize.failed"));
    },
  });

  const handleDeny = () => {
    if (!isSafeLoopbackCallback(redirectUri)) {
      navigate("/", { replace: true });
      return;
    }
    const target = new URL(redirectUri);
    target.searchParams.set("error", "access_denied");
    if (state) target.searchParams.set("state", state);
    window.location.assign(target.toString());
  };

  if (!user) return null;

  return (
    <div
      style={{
        minHeight: "100vh",
        position: "relative",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: token.colorBgLayout,
        padding: 16,
      }}
    >
      <div style={{ position: "absolute", top: 16, right: 24 }}>
        <PreferenceControls />
      </div>

      <Card
        style={{
          width: "100%",
          maxWidth: 460,
          boxShadow: token.boxShadowSecondary,
        }}
      >
        {!isValidRequest ? (
          <Result
            status="warning"
            title={t("oauth.authorize.invalidTitle")}
            subTitle={t("oauth.authorize.invalidSubtitle")}
            extra={
              <Button type="primary" onClick={() => navigate("/")}>
                {t("guard.backHome")}
              </Button>
            }
          />
        ) : (
          <Space direction="vertical" size={20} style={{ width: "100%" }}>
            <div style={{ textAlign: "center" }}>
              <SafetyOutlined
                style={{
                  fontSize: 36,
                  color: token.colorPrimary,
                  marginBottom: 8,
                }}
              />
              <Title level={4} style={{ margin: 0 }}>
                {t("oauth.authorize.title")}
              </Title>
              <Text type="secondary">
                {t("oauth.authorize.clientLabel")}:{" "}
                <Text strong>Playcraft CLI</Text>
                {deviceLabel ? ` (${deviceLabel})` : ""}
              </Text>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "10px 14px",
                borderRadius: token.borderRadius,
                background: token.colorFillQuaternary,
              }}
            >
              <UserAvatar
                size={36}
                src={user.avatar}
                name={user.nickName || user.username}
              />
              <div>
                <Text strong style={{ display: "block" }}>
                  {user.nickName || user.username}
                </Text>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  @{user.username}
                </Text>
              </div>
            </div>

            <div>
              <Text
                type="secondary"
                style={{ display: "block", marginBottom: 6, fontSize: 13 }}
              >
                {t("oauth.authorize.tenantLabel")}
              </Text>
              <Select
                style={{ width: "100%" }}
                value={resolvedTenantId || undefined}
                onChange={setSelectedTenantId}
                options={activeTenants.map((item) => ({
                  value: item.id,
                  label: `${item.name} (${item.code})`,
                }))}
              />
            </div>

            <div>
              <Text
                type="secondary"
                style={{ display: "block", marginBottom: 8, fontSize: 13 }}
              >
                {t("oauth.authorize.permissionsLabel")}
              </Text>
              <Space wrap>
                {requestedPermissions.map((code) => (
                  <Tag
                    key={code}
                    icon={<CheckCircleOutlined />}
                    color="geekblue"
                  >
                    {t(`perm.${code}.label` as MessageKey) ?? code}
                  </Tag>
                ))}
              </Space>
            </div>

            <Divider style={{ margin: "4px 0" }} />

            <Space style={{ width: "100%", justifyContent: "flex-end" }}>
              <Button onClick={handleDeny} disabled={approveMutation.isPending}>
                {t("oauth.authorize.deny")}
              </Button>
              <Button
                type="primary"
                loading={approveMutation.isPending}
                disabled={!resolvedTenantId}
                onClick={() => approveMutation.mutate()}
              >
                {t("oauth.authorize.approve")}
              </Button>
            </Space>
          </Space>
        )}
      </Card>
    </div>
  );
}
