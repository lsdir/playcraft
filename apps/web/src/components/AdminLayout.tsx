import {
  ApartmentOutlined,
  DeploymentUnitOutlined,
  DownOutlined,
  FileSearchOutlined,
  LogoutOutlined,
  SafetyCertificateOutlined,
  ScheduleOutlined,
  SettingOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { type MenuDataItem, ProLayout } from "@ant-design/pro-components";
import {
  App as AntdApp,
  Button,
  Dropdown,
  type MenuProps,
  Space,
  Spin,
} from "antd";
import { useEffect, useRef, useState } from "react";
import {
  Link,
  Outlet,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import { useThemeMode } from "../preferences/ThemeContext.tsx";
import { TENANT_QUERY_KEY, withTenantQuery } from "../utils/urlQuery.ts";
import { PreferenceControls } from "./PreferenceControls.tsx";
import { UserAvatar } from "./UserAvatar.tsx";

export function AdminLayout() {
  const { user, hasPermission, switchTenant, logout } = useAuth();
  const { t } = useI18n();
  const { mode } = useThemeMode();
  const { message } = AntdApp.useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [switchingTenant, setSwitchingTenant] = useState(false);
  const syncingTenantRef = useRef<string | null>(null);

  const activeTenantCode = user?.currentTenant?.code ?? "";
  const urlTenantCode = searchParams.get(TENANT_QUERY_KEY)?.trim() ?? "";
  const pendingUrlTenant =
    urlTenantCode &&
    urlTenantCode !== activeTenantCode &&
    user?.tenants.find((item) => item.code === urlTenantCode);

  useEffect(() => {
    if (!user || !activeTenantCode) return;

    const syncUrlToActiveTenant = () => {
      const next = new URLSearchParams(searchParams);
      next.set(TENANT_QUERY_KEY, activeTenantCode);
      setSearchParams(next, { replace: true });
    };

    if (!urlTenantCode) {
      syncUrlToActiveTenant();
      return;
    }

    if (urlTenantCode === activeTenantCode) {
      syncingTenantRef.current = null;
      return;
    }

    const matched = user.tenants.find((item) => item.code === urlTenantCode);
    if (!matched) {
      syncUrlToActiveTenant();
      return;
    }

    if (syncingTenantRef.current === matched.id) {
      return;
    }
    syncingTenantRef.current = matched.id;
    setSwitchingTenant(true);
    void switchTenant(matched.id)
      .catch(syncUrlToActiveTenant)
      .finally(() => {
        syncingTenantRef.current = null;
        setSwitchingTenant(false);
      });
  }, [
    user,
    activeTenantCode,
    urlTenantCode,
    searchParams,
    setSearchParams,
    switchTenant,
  ]);

  const aiChildren: MenuDataItem[] = [];
  if (hasPermission("model:read")) {
    aiChildren.push({
      path: "/ai/model-providers",
      name: t("menu.models"),
      icon: <DeploymentUnitOutlined />,
    });
  }

  const adminChildren: MenuDataItem[] = [];
  if (hasPermission("tenant:read")) {
    adminChildren.push({
      path: "/admin/tenants",
      name: t("menu.tenants"),
      icon: <ApartmentOutlined />,
    });
  }
  if (hasPermission("user:read")) {
    adminChildren.push({
      path: "/admin/users",
      name: t("menu.users"),
      icon: <UserOutlined />,
    });
  }
  if (hasPermission("member:read")) {
    adminChildren.push({
      path: "/admin/members",
      name: t("menu.members"),
      icon: <TeamOutlined />,
    });
  }
  if (hasPermission("role:read")) {
    adminChildren.push({
      path: "/admin/roles",
      name: t("menu.roles"),
      icon: <SafetyCertificateOutlined />,
    });
  }
  if (hasPermission("job:read")) {
    adminChildren.push({
      path: "/admin/jobs",
      name: t("menu.jobs"),
      icon: <ScheduleOutlined />,
    });
  }
  if (hasPermission("operation_log:read")) {
    adminChildren.push({
      path: "/admin/operation-logs",
      name: t("menu.operationLogs"),
      icon: <FileSearchOutlined />,
    });
  }

  const visibleMenuCount = aiChildren.length + adminChildren.length;
  const routes: MenuDataItem[] = [
    ...(aiChildren.length > 0
      ? [
          {
            path: "/ai",
            name: t("menu.ai"),
            icon: <ThunderboltOutlined />,
            children: aiChildren,
          },
        ]
      : []),
    ...(adminChildren.length > 0
      ? [
          {
            path: "/admin",
            name: t("menu.admin"),
            icon: <SettingOutlined />,
            children: adminChildren,
          },
        ]
      : []),
    {
      path: "/profile",
      name: t("profile.title"),
      hideInMenu: true,
    },
  ];

  const userMenuItems: MenuProps["items"] = [
    {
      key: "profile",
      icon: <UserOutlined />,
      label: t("userMenu.profile"),
      onClick: () => navigate(withTenantQuery("/profile", activeTenantCode)),
    },
    {
      type: "divider",
    },
    {
      key: "logout",
      icon: <LogoutOutlined />,
      label: t("userMenu.logout"),
      danger: true,
      onClick: async () => {
        await logout();
        message.success(t("userMenu.logoutSuccess"));
        navigate("/login", { replace: true });
      },
    },
  ];

  return (
    <ProLayout
      title={t("app.title")}
      logo="/logo.svg"
      layout="mix"
      navTheme={mode === "dark" ? "realDark" : "light"}
      fixSiderbar
      fixedHeader
      location={{ pathname: location.pathname }}
      route={{ path: "/", routes }}
      menu={{ defaultOpenAll: true }}
      menuRender={visibleMenuCount > 0 ? undefined : false}
      onMenuHeaderClick={() => navigate(withTenantQuery("/", activeTenantCode))}
      actionsRender={() => [
        ...(user && user.tenants.length > 0
          ? [
              <Dropdown
                key="tenant-switcher"
                disabled={user.tenants.length <= 1}
                placement="bottomRight"
                menu={{
                  items: user.tenants.map((tenant) => ({
                    key: tenant.id,
                    label: tenant.name,
                  })),
                  selectedKeys: user.tenantId ? [user.tenantId] : [],
                  onClick: async ({ key }) => {
                    if (key === user.tenantId) return;
                    setSwitchingTenant(true);
                    try {
                      const updated = await switchTenant(key);
                      if (updated.currentTenant) {
                        setSearchParams(
                          { [TENANT_QUERY_KEY]: updated.currentTenant.code },
                          { replace: true },
                        );
                      }
                      message.success(
                        t("tenantSwitcher.switched", {
                          name: updated.currentTenant?.name ?? "",
                        }),
                      );
                    } catch (error) {
                      message.error(
                        resolveApiErrorMessage(
                          error,
                          t,
                          "tenantSwitcher.switchFailed",
                        ),
                      );
                    } finally {
                      setSwitchingTenant(false);
                    }
                  },
                }}
              >
                <Button
                  type="text"
                  icon={<ApartmentOutlined />}
                  loading={switchingTenant}
                  style={
                    user.tenants.length <= 1 ? { cursor: "default" } : undefined
                  }
                >
                  <Space size={4}>
                    <span>
                      {user.currentTenant?.name ??
                        t("tenantSwitcher.placeholder")}
                    </span>
                    {user.tenants.length > 1 && (
                      <DownOutlined style={{ fontSize: 10 }} />
                    )}
                  </Space>
                </Button>
              </Dropdown>,
            ]
          : []),
        <PreferenceControls key="preferences" />,
      ]}
      breadcrumbRender={(routers = []) => [
        { path: "/", title: t("menu.home") },
        ...routers,
      ]}
      itemRender={(route) => {
        const linkPath =
          "linkPath" in route && typeof route.linkPath === "string"
            ? route.linkPath
            : undefined;
        const target = withTenantQuery(
          linkPath || route.path || "/",
          activeTenantCode,
        );
        return <Link to={target}>{route.title}</Link>;
      }}
      menuItemRender={(item, dom) => {
        const isNested =
          Array.isArray(item.pro_layout_parentKeys) &&
          item.pro_layout_parentKeys.length > 0;
        const target = withTenantQuery(item.path ?? "/", activeTenantCode);
        return (
          <a
            href={target}
            onClick={(e) => {
              e.preventDefault();
              if (item.path) navigate(target);
            }}
          >
            {isNested && item.icon ? (
              <Space size={8}>
                {item.icon}
                {dom}
              </Space>
            ) : (
              dom
            )}
          </a>
        );
      }}
      avatarProps={
        user
          ? {
              title: user.nickName || user.username,
              render: () => {
                const displayName = user.nickName || user.username;
                return (
                  <Dropdown
                    menu={{ items: userMenuItems }}
                    placement="bottomRight"
                  >
                    <Space size={8} style={{ cursor: "pointer" }}>
                      <UserAvatar
                        src={user.avatar}
                        name={displayName}
                        size="small"
                      />
                      <span>{displayName}</span>
                    </Space>
                  </Dropdown>
                );
              },
            }
          : undefined
      }
      style={{ minHeight: "100vh" }}
    >
      {pendingUrlTenant ? (
        <div
          style={{
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            minHeight: 320,
          }}
        >
          <Spin size="large" />
        </div>
      ) : (
        <Outlet key={user?.tenantId ?? "none"} />
      )}
    </ProLayout>
  );
}
