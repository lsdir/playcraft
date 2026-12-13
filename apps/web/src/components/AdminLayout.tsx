import {
  FileSearchOutlined,
  LogoutOutlined,
  SafetyCertificateOutlined,
  ScheduleOutlined,
  SettingOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { type MenuDataItem, ProLayout } from "@ant-design/pro-components";
import { App as AntdApp, Dropdown, type MenuProps, Space } from "antd";
import { Link, Outlet, useLocation, useNavigate } from "react-router";
import { useAuth } from "../auth/AuthContext.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import { useThemeMode } from "../preferences/ThemeContext.tsx";
import { PreferenceControls } from "./PreferenceControls.tsx";
import { UserAvatar } from "./UserAvatar.tsx";

export function AdminLayout() {
  const { user, hasPermission, logout } = useAuth();
  const { t } = useI18n();
  const { mode } = useThemeMode();
  const { message } = AntdApp.useApp();
  const navigate = useNavigate();
  const location = useLocation();

  const adminChildren: MenuDataItem[] = [];
  if (hasPermission("user:read")) {
    adminChildren.push({
      path: "/admin/users",
      name: t("menu.users"),
      icon: <UserOutlined />,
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

  const visibleMenuCount = adminChildren.length;
  const routes: MenuDataItem[] = [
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
      onClick: () => navigate("/profile"),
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
      onMenuHeaderClick={() => navigate("/")}
      actionsRender={() => [<PreferenceControls key="preferences" />]}
      breadcrumbRender={(routers = []) => [
        { path: "/", title: t("menu.home") },
        ...routers,
      ]}
      itemRender={(route) => {
        const linkPath =
          "linkPath" in route && typeof route.linkPath === "string"
            ? route.linkPath
            : undefined;
        const target = linkPath || route.path || "/";
        return <Link to={target}>{route.title}</Link>;
      }}
      menuItemRender={(item, dom) => {
        const isNested =
          Array.isArray(item.pro_layout_parentKeys) &&
          item.pro_layout_parentKeys.length > 0;
        return (
          <a
            href={item.path ?? "/"}
            onClick={(e) => {
              e.preventDefault();
              if (item.path) navigate(item.path);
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
      <Outlet />
    </ProLayout>
  );
}
