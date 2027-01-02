import {
  ApartmentOutlined,
  ApiOutlined,
  AppstoreOutlined,
  ClockCircleOutlined,
  ClusterOutlined,
  DeploymentUnitOutlined,
  DownOutlined,
  FileSearchOutlined,
  FunctionOutlined,
  HistoryOutlined,
  HomeOutlined,
  KeyOutlined,
  LogoutOutlined,
  SafetyCertificateOutlined,
  ScheduleOutlined,
  SettingOutlined,
  TeamOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { type MenuDataItem, ProLayout } from "@ant-design/pro-components";
import {
  App as AntdApp,
  Breadcrumb,
  Button,
  Dropdown,
  type MenuProps,
  Space,
  Spin,
  theme,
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
import { AiSparkleIcon } from "./AiSparkleIcon.tsx";
import { PortalAgentDrawer } from "./PortalAgentDrawer.tsx";
import { PreferenceControls } from "./PreferenceControls.tsx";
import { UserAvatar } from "./UserAvatar.tsx";

export function AdminLayout() {
  const { user, hasPermission, switchTenant, logout } = useAuth();
  const { t } = useI18n();
  const { mode } = useThemeMode();
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [switchingTenant, setSwitchingTenant] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const syncingTenantRef = useRef<string | null>(null);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "j" &&
        !event.altKey &&
        !event.shiftKey
      ) {
        event.preventDefault();
        setAgentOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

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

  const workspaceChildren: MenuDataItem[] = [];
  if (hasPermission("playbook:read")) {
    workspaceChildren.push({
      path: "/workspace/playbooks",
      name: t("menu.playbooksManage"),
      icon: <FunctionOutlined />,
      children: [
        {
          path: "/workspace/playbooks/detail",
          name: t("playbooks.detailTitle"),
          hideInMenu: true,
        },
        {
          path: "/workspace/playbooks/edit",
          name: t("playbooks.editorTitle"),
          hideInMenu: true,
        },
      ],
    });
  }
  if (hasPermission("playbook_execution:read")) {
    workspaceChildren.push({
      path: "/workspace/executions",
      name: t("menu.playbookExecutions"),
      icon: <HistoryOutlined />,
    });
  }
  if (hasPermission("playbook:read")) {
    workspaceChildren.push({
      path: "/workspace/schedules",
      name: t("menu.playbookSchedules"),
      icon: <ClockCircleOutlined />,
    });
  }

  const integrationChildren: MenuDataItem[] = [];
  if (hasPermission("connector:read")) {
    integrationChildren.push({
      path: "/integrations/connectors",
      name: t("menu.connectors"),
      icon: <ApiOutlined />,
      children: [
        {
          path: "/integrations/connectors/detail",
          name: t("connectors.detailTitle"),
          hideInMenu: true,
        },
        {
          path: "/integrations/connectors/edit",
          name: t("connectors.editorTitle"),
          hideInMenu: true,
        },
      ],
    });
  }
  if (hasPermission("model:read")) {
    integrationChildren.push({
      path: "/integrations/models",
      name: t("menu.models"),
      icon: <DeploymentUnitOutlined />,
    });
  }
  if (hasPermission("variable:read")) {
    integrationChildren.push({
      path: "/integrations/variables",
      name: t("menu.variables"),
      icon: <KeyOutlined />,
      children: [
        {
          path: "/integrations/variables/detail",
          name: t("variables.detailTitle"),
          hideInMenu: true,
        },
      ],
    });
  }

  const accessChildren: MenuDataItem[] = [];
  if (hasPermission("member:read")) {
    accessChildren.push({
      path: "/access/members",
      name: t("menu.members"),
      icon: <TeamOutlined />,
    });
  }
  if (hasPermission("role:read")) {
    accessChildren.push({
      path: "/access/roles",
      name: t("menu.roles"),
      icon: <SafetyCertificateOutlined />,
    });
  }
  if (hasPermission("user:read")) {
    accessChildren.push({
      path: "/access/users",
      name: t("menu.users"),
      icon: <UserOutlined />,
    });
  }
  if (hasPermission("tenant:read")) {
    accessChildren.push({
      path: "/access/tenants",
      name: t("menu.tenants"),
      icon: <ApartmentOutlined />,
    });
  }
  if (hasPermission("app_credential:read")) {
    accessChildren.push({
      path: "/access/app-credentials",
      name: t("menu.appCredentials"),
      icon: <KeyOutlined />,
    });
  }

  const systemChildren: MenuDataItem[] = [];
  if (hasPermission("job:read")) {
    systemChildren.push({
      path: "/system/jobs",
      name: t("menu.jobs"),
      icon: <ScheduleOutlined />,
    });
  }
  if (hasPermission("operation_log:read")) {
    systemChildren.push({
      path: "/system/operation-logs",
      name: t("menu.operationLogs"),
      icon: <FileSearchOutlined />,
    });
  }

  const visibleMenuCount =
    workspaceChildren.length +
    integrationChildren.length +
    accessChildren.length +
    systemChildren.length;
  const routes: MenuDataItem[] = [
    ...(visibleMenuCount > 0
      ? [
          {
            path: "/",
            name: t("menu.home"),
            icon: <HomeOutlined />,
          },
        ]
      : []),
    ...(workspaceChildren.length > 0
      ? [
          {
            path: "/workspace",
            name: t("menu.workspace"),
            icon: <AppstoreOutlined />,
            children: workspaceChildren,
          },
        ]
      : []),
    ...(integrationChildren.length > 0
      ? [
          {
            path: "/integrations",
            name: t("menu.integrations"),
            icon: <ClusterOutlined />,
            children: integrationChildren,
          },
        ]
      : []),
    ...(accessChildren.length > 0
      ? [
          {
            path: "/access",
            name: t("menu.access"),
            icon: <TeamOutlined />,
            children: accessChildren,
          },
        ]
      : []),
    ...(systemChildren.length > 0
      ? [
          {
            path: "/system",
            name: t("menu.system"),
            icon: <SettingOutlined />,
            children: systemChildren,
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

  const headerBreadcrumbs = buildHeaderBreadcrumbs(
    routes,
    location.pathname,
    t("menu.home"),
  );
  const displayName = user ? user.nickName || user.username : "";

  return (
    <ProLayout
      title={t("app.title")}
      logo="/logo.svg"
      layout="side"
      navTheme={mode === "dark" ? "realDark" : "light"}
      fixSiderbar
      location={{ pathname: location.pathname }}
      route={{ path: "/", routes }}
      menu={{ defaultOpenAll: true }}
      menuRender={visibleMenuCount > 0 ? undefined : false}
      onMenuHeaderClick={() => navigate(withTenantQuery("/", activeTenantCode))}
      headerRender={false}
      actionsRender={() => []}
      breadcrumbRender={() => []}
      contentStyle={{ padding: 0 }}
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
      style={{ minHeight: "100vh" }}
    >
      <header
        style={{
          position: "sticky",
          top: 0,
          zIndex: 19,
          height: 56,
          padding: "0 24px 0 32px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          background: token.colorBgContainer,
          borderBottom: `1px solid ${token.colorBorderSecondary}`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", minWidth: 0 }}>
          {headerBreadcrumbs.length > 0 && (
            <Breadcrumb
              items={headerBreadcrumbs.map((crumb, idx) => {
                const isLast = idx === headerBreadcrumbs.length - 1;
                const menu =
                  crumb.options && crumb.options.length > 0
                    ? {
                        style: {
                          padding: 4,
                          minWidth: 136,
                          border: `1px solid ${token.colorBorderSecondary}`,
                          boxShadow: token.boxShadowSecondary,
                        },
                        items: crumb.options.map((opt) => ({
                          key: opt.key,
                          icon: opt.icon,
                          label: opt.title,
                          style: {
                            fontSize: 13,
                            lineHeight: "22px",
                            paddingBlock: 4,
                            paddingInline: 10,
                          },
                          onClick: () =>
                            navigate(
                              withTenantQuery(opt.targetPath, activeTenantCode),
                            ),
                        })),
                        selectedKeys: crumb.selectedOptionKey
                          ? [crumb.selectedOptionKey]
                          : [],
                      }
                    : undefined;

                const dropdownProps = menu
                  ? ({ placement: "bottomLeft" } as const)
                  : undefined;

                if (isLast || !crumb.path) {
                  return { title: crumb.title, menu, dropdownProps };
                }
                return {
                  title: (
                    <Link to={withTenantQuery(crumb.path, activeTenantCode)}>
                      {crumb.title}
                    </Link>
                  ),
                  menu,
                  dropdownProps,
                };
              })}
            />
          )}
        </div>

        <Space size={8} style={{ flexShrink: 0 }}>
          {user && user.tenants.length > 0 && (
            <Dropdown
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
            </Dropdown>
          )}
          <Button
            type="text"
            icon={<AiSparkleIcon size={16} />}
            onClick={() => setAgentOpen(true)}
            aria-label={t("portalAgent.title")}
          />
          <PreferenceControls />
          {user && (
            <Dropdown menu={{ items: userMenuItems }} placement="bottomRight">
              <Space
                size={8}
                style={{ cursor: "pointer", paddingInlineStart: 4 }}
              >
                <UserAvatar src={user.avatar} name={displayName} size="small" />
                <span>{displayName}</span>
              </Space>
            </Dropdown>
          )}
        </Space>
      </header>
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
      <PortalAgentDrawer
        key={user?.tenantId ?? "none"}
        open={agentOpen}
        onClose={() => setAgentOpen(false)}
      />
    </ProLayout>
  );
}

interface CrumbOption {
  key: string;
  title: string;
  icon?: React.ReactNode;
  targetPath: string;
}

interface CrumbEntry {
  path?: string;
  title: string;
  options?: CrumbOption[];
  selectedOptionKey?: string;
}

function resolveFirstLeafPath(item: MenuDataItem): string {
  const visibleChildren = (item.children ?? []).filter((c) => !c.hideInMenu);
  if (visibleChildren.length > 0 && visibleChildren[0]) {
    return resolveFirstLeafPath(visibleChildren[0]);
  }
  return item.path ?? "/";
}

function toCrumbOptions(items: MenuDataItem[]): CrumbOption[] {
  return items
    .filter((item) => !item.hideInMenu && typeof item.name === "string")
    .map((item) => ({
      key: item.path ?? String(item.name),
      title: String(item.name),
      icon: item.icon,
      targetPath: resolveFirstLeafPath(item),
    }));
}

function matchRoutePattern(pattern: string, pathname: string): boolean {
  if (pattern === pathname) return true;
  if (!pattern.includes(":")) return false;
  const patternParts = pattern.split("/").filter(Boolean);
  const pathParts = pathname.split("/").filter(Boolean);
  if (patternParts.length !== pathParts.length) return false;
  return patternParts.every(
    (part, i) => part.startsWith(":") || part === pathParts[i],
  );
}

function findBreadcrumbTrail(
  items: MenuDataItem[],
  pathname: string,
): CrumbEntry[] | null {
  for (const item of items) {
    const itemPath = item.path ?? "";
    const label = typeof item.name === "string" ? item.name : "";
    if (itemPath && matchRoutePattern(itemPath, pathname)) {
      return label ? [{ path: itemPath, title: label }] : [];
    }
    if (Array.isArray(item.children) && item.children.length > 0) {
      const childTrail = findBreadcrumbTrail(item.children, pathname);
      if (childTrail) {
        const options = toCrumbOptions(item.children);
        const selectedOptionKey = childTrail[0]?.path;
        return label
          ? [
              {
                path: itemPath || undefined,
                title: label,
                options: options.length > 0 ? options : undefined,
                selectedOptionKey,
              },
              ...childTrail,
            ]
          : childTrail;
      }
    }
  }
  return null;
}

function buildHeaderBreadcrumbs(
  routes: MenuDataItem[],
  pathname: string,
  homeLabel: string,
): CrumbEntry[] {
  if (pathname === "/") return [];
  const trail = findBreadcrumbTrail(routes, pathname);
  if (!trail || trail.length === 0) return [];
  const rootOptions = toCrumbOptions(
    routes.filter((item) => item.path !== "/"),
  );
  return [
    {
      path: "/",
      title: homeLabel,
      options: rootOptions.length > 0 ? rootOptions : undefined,
      selectedOptionKey: trail[0]?.path,
    },
    ...trail,
  ];
}
