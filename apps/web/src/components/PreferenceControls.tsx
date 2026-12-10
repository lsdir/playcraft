import { GlobalOutlined, MoonOutlined, SunOutlined } from "@ant-design/icons";
import { Button, Dropdown, Space, Tooltip } from "antd";
import type { MenuProps } from "antd";
import { type AppLocale, useI18n } from "../preferences/I18nContext.tsx";
import { useThemeMode } from "../preferences/ThemeContext.tsx";

export function PreferenceControls() {
  const { locale, setLocale, t } = useI18n();
  const { mode, toggleMode } = useThemeMode();

  const languageItems: MenuProps["items"] = [
    {
      key: "zh-CN",
      label: "简体中文",
      onClick: () => setLocale("zh-CN"),
    },
    {
      key: "en-US",
      label: "English",
      onClick: () => setLocale("en-US"),
    },
  ];

  const handleSelect = (next: AppLocale) => {
    setLocale(next);
  };

  return (
    <Space size={4}>
      <Tooltip
        title={
          mode === "dark" ? t("pref.theme.toLight") : t("pref.theme.toDark")
        }
      >
        <Button
          type="text"
          icon={mode === "dark" ? <SunOutlined /> : <MoonOutlined />}
          onClick={toggleMode}
          aria-label={
            mode === "dark" ? t("pref.theme.toLight") : t("pref.theme.toDark")
          }
        />
      </Tooltip>

      <Dropdown
        menu={{
          items: languageItems,
          selectedKeys: [locale],
          onClick: ({ key }) => handleSelect(key as AppLocale),
        }}
        placement="bottomRight"
      >
        <Button type="text" icon={<GlobalOutlined />}>
          {locale === "zh-CN" ? "中文" : "EN"}
        </Button>
      </Dropdown>
    </Space>
  );
}
