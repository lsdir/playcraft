import type { PermissionCode } from "@af/shared";
import { QuestionCircleOutlined, SearchOutlined } from "@ant-design/icons";
import {
  Button,
  Checkbox,
  Empty,
  Input,
  Space,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import { useMemo, useState } from "react";
import { useI18n } from "../preferences/I18nContext.tsx";

const { Text } = Typography;

export interface LocalizedPermissionItem {
  code: PermissionCode;
  label: string;
  description: string;
}

export interface LocalizedPermissionGroup {
  group: string;
  groupLabel: string;
  items: LocalizedPermissionItem[];
}

export interface PermissionSelectorProps {
  readonly groups: readonly LocalizedPermissionGroup[];
  readonly value?: PermissionCode[];
  readonly onChange?: (next: PermissionCode[]) => void;
}

export function PermissionSelector({
  groups,
  value = [],
  onChange,
}: PermissionSelectorProps) {
  const { t } = useI18n();
  const { token } = theme.useToken();
  const [keyword, setKeyword] = useState("");

  const selectedSet = useMemo(() => new Set<PermissionCode>(value), [value]);

  const allCodes = useMemo(
    () => groups.flatMap((group) => group.items.map((item) => item.code)),
    [groups],
  );

  const filteredGroups = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return groups;

    return groups
      .map((group) => {
        if (group.groupLabel.toLowerCase().includes(q)) {
          return group;
        }
        const matchedItems = group.items.filter(
          (item) =>
            item.label.toLowerCase().includes(q) ||
            item.code.toLowerCase().includes(q) ||
            item.description.toLowerCase().includes(q),
        );
        return { ...group, items: matchedItems };
      })
      .filter((group) => group.items.length > 0);
  }, [groups, keyword]);

  const allSelected =
    allCodes.length > 0 && allCodes.every((code) => selectedSet.has(code));
  const someSelected = selectedSet.size > 0 && !allSelected;

  const emitChange = (nextSet: Set<PermissionCode>) => {
    onChange?.(allCodes.filter((code) => nextSet.has(code)));
  };

  const toggleAll = (checked: boolean) => {
    emitChange(checked ? new Set(allCodes) : new Set());
  };

  const toggleGroup = (codes: readonly PermissionCode[], checked: boolean) => {
    const next = new Set(selectedSet);
    for (const code of codes) {
      if (checked) {
        next.add(code);
      } else {
        next.delete(code);
      }
    }
    emitChange(next);
  };

  const toggleOne = (code: PermissionCode) => {
    const next = new Set(selectedSet);
    if (next.has(code)) {
      next.delete(code);
    } else {
      next.add(code);
    }
    emitChange(next);
  };

  return (
    <div
      style={{
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadiusLG,
        background: token.colorBgContainer,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
          padding: "10px 14px",
          borderBottom: `1px solid ${token.colorBorderSecondary}`,
          background: token.colorFillAlter,
        }}
      >
        <Space size={8}>
          <Checkbox
            checked={allSelected}
            indeterminate={someSelected}
            onChange={(e) => toggleAll(e.target.checked)}
          >
            {t("common.selectAll")}
          </Checkbox>
          <Tag
            color={selectedSet.size > 0 ? "blue" : "default"}
            style={{ marginInlineEnd: 0 }}
          >
            {selectedSet.size} / {allCodes.length}
          </Tag>
        </Space>

        <Space size={8}>
          <Input
            size="small"
            allowClear
            prefix={
              <SearchOutlined style={{ color: token.colorTextQuaternary }} />
            }
            placeholder={t("roles.perm.searchPlaceholder")}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            style={{ width: 200 }}
          />
          {selectedSet.size > 0 && (
            <Button
              type="link"
              size="small"
              style={{ paddingInline: 4 }}
              onClick={() => toggleAll(false)}
            >
              {t("common.clear")}
            </Button>
          )}
        </Space>
      </div>

      <div
        style={{
          maxHeight: 420,
          overflowY: "auto",
          padding: 12,
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        {filteredGroups.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : (
          filteredGroups.map((group) => {
            const groupCodes = group.items.map((item) => item.code);
            const selectedCount = groupCodes.filter((code) =>
              selectedSet.has(code),
            ).length;
            const groupAllChecked =
              groupCodes.length > 0 && selectedCount === groupCodes.length;
            const groupIndeterminate =
              selectedCount > 0 && selectedCount < groupCodes.length;

            return (
              <div
                key={group.group}
                style={{
                  flexShrink: 0,
                  border: `1px solid ${token.colorBorderSecondary}`,
                  borderRadius: token.borderRadius,
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "8px 12px",
                    background: token.colorFillQuaternary,
                    borderBottom: `1px solid ${token.colorBorderSecondary}`,
                  }}
                >
                  <Checkbox
                    checked={groupAllChecked}
                    indeterminate={groupIndeterminate}
                    onChange={(e) => toggleGroup(groupCodes, e.target.checked)}
                  >
                    <Text strong>{group.groupLabel}</Text>
                  </Checkbox>
                  <Text
                    type={selectedCount > 0 ? undefined : "secondary"}
                    style={{ fontSize: 12 }}
                  >
                    {selectedCount} / {groupCodes.length}
                  </Text>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                    gap: 8,
                    padding: 10,
                  }}
                >
                  {group.items.map((item) => {
                    const checked = selectedSet.has(item.code);
                    const inputId = `perm-${item.code}`;
                    return (
                      <label
                        key={item.code}
                        htmlFor={inputId}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          padding: "8px 10px",
                          borderRadius: token.borderRadiusSM,
                          border: `1px solid ${
                            checked
                              ? token.colorPrimaryBorder
                              : token.colorBorderSecondary
                          }`,
                          background: checked
                            ? token.colorPrimaryBg
                            : token.colorBgContainer,
                          cursor: "pointer",
                          transition: "border-color 0.15s, background 0.15s",
                        }}
                      >
                        <Space size={8} style={{ minWidth: 0 }}>
                          <Checkbox
                            id={inputId}
                            checked={checked}
                            onChange={() => toggleOne(item.code)}
                          />
                          <Text ellipsis>{item.label}</Text>
                        </Space>

                        <Tooltip title={`${item.description} (${item.code})`}>
                          <QuestionCircleOutlined
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                            }}
                            style={{
                              color: token.colorTextTertiary,
                              flexShrink: 0,
                            }}
                          />
                        </Tooltip>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
