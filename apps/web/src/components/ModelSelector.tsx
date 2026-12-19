import type { ModelType } from "@pc/shared";
import { useQuery } from "@tanstack/react-query";
import { Select } from "antd";
import { useMemo } from "react";
import { fetchModelOptions } from "../api/admin.ts";
import { useI18n } from "../preferences/I18nContext.tsx";

export interface SelectedModelValue {
  providerId: string;
  modelId: string;
}

export interface ModelSelectorProps {
  readonly modelType?: ModelType;
  readonly value?: SelectedModelValue;
  readonly onChange?: (next: SelectedModelValue | undefined) => void;
  readonly placeholder?: string;
  readonly disabled?: boolean;
  readonly allowClear?: boolean;
  readonly size?: "small" | "middle" | "large";
  readonly variant?: "outlined" | "borderless" | "filled";
  readonly popupMatchSelectWidth?: boolean | number;
  readonly style?: React.CSSProperties;
}

const VALUE_SEPARATOR = "::";

function encodeValue(val: SelectedModelValue | undefined): string | undefined {
  if (!val?.providerId || !val?.modelId) return undefined;
  return `${val.providerId}${VALUE_SEPARATOR}${val.modelId}`;
}

function decodeValue(raw: string | undefined): SelectedModelValue | undefined {
  if (!raw) return undefined;
  const idx = raw.indexOf(VALUE_SEPARATOR);
  if (idx <= 0) return undefined;
  return {
    providerId: raw.slice(0, idx),
    modelId: raw.slice(idx + VALUE_SEPARATOR.length),
  };
}

export function ModelSelector({
  modelType,
  value,
  onChange,
  placeholder,
  disabled,
  allowClear = true,
  size,
  variant,
  popupMatchSelectWidth,
  style,
}: ModelSelectorProps) {
  const { t } = useI18n();

  const query = useQuery({
    queryKey: ["model-options", modelType ?? "all"],
    queryFn: () => fetchModelOptions({ modelType }),
  });

  const options = useMemo(
    () =>
      (query.data ?? []).map((group) => ({
        label: group.providerName,
        options: group.models.map((item) => ({
          value: encodeValue({
            providerId: item.providerId,
            modelId: item.modelId,
          }),
          label: item.name,
          searchText:
            `${group.providerName} ${item.name} ${item.modelId}`.toLowerCase(),
        })),
      })),
    [query.data],
  );

  return (
    <Select
      showSearch
      allowClear={allowClear}
      disabled={disabled}
      size={size}
      variant={variant}
      popupMatchSelectWidth={popupMatchSelectWidth}
      loading={query.isLoading}
      style={{ minWidth: 220, ...style }}
      placeholder={placeholder ?? t("models.selector.placeholder")}
      value={encodeValue(value)}
      options={options}
      filterOption={(input, option) => {
        const text =
          option &&
          "searchText" in option &&
          typeof option.searchText === "string"
            ? option.searchText
            : "";
        return text.includes(input.trim().toLowerCase());
      }}
      onChange={(next) => onChange?.(decodeValue(next))}
    />
  );
}
