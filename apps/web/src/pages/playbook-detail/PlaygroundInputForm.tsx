import {
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Switch,
  Typography,
} from "antd";
import { useI18n } from "../../preferences/I18nContext.tsx";

const { Text } = Typography;

export interface PlaygroundInputFormProps {
  readonly schema: Record<string, unknown>;
  readonly value: Record<string, unknown>;
  readonly onChange: (next: Record<string, unknown>) => void;
}

interface SchemaProperty {
  type?: string;
  description?: string;
  enum?: unknown[];
  default?: unknown;
}

function getSchemaProperties(
  schema: Record<string, unknown>,
): Record<string, SchemaProperty> {
  const props = schema.properties;
  if (!props || typeof props !== "object" || Array.isArray(props)) return {};
  return props as Record<string, SchemaProperty>;
}

function getRequiredSet(schema: Record<string, unknown>): Set<string> {
  return new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((k): k is string => typeof k === "string")
      : [],
  );
}

export function PlaygroundInputForm({
  schema,
  value,
  onChange,
}: PlaygroundInputFormProps) {
  const { t } = useI18n();
  const props = getSchemaProperties(schema);
  const required = getRequiredSet(schema);
  const entries = Object.entries(props);

  if (entries.length === 0) {
    return (
      <div style={{ padding: 20 }}>
        <Text type="secondary">{t("playbooks.detail.noInputFields")}</Text>
      </div>
    );
  }

  const updateField = (key: string, nextVal: unknown) => {
    onChange({ ...value, [key]: nextVal });
  };

  return (
    <Form
      layout="vertical"
      size="small"
      style={{ padding: "12px 20px", overflowY: "auto", height: "100%" }}
    >
      {entries.map(([key, prop]) => {
        const fieldValue = value[key];
        const label = (
          <Space size={6}>
            <Text strong style={{ fontSize: 12 }}>
              {key}
            </Text>
            {prop.description && (
              <Text type="secondary" style={{ fontSize: 12 }}>
                {prop.description}
              </Text>
            )}
          </Space>
        );

        if (Array.isArray(prop.enum) && prop.enum.length > 0) {
          return (
            <Form.Item
              key={key}
              label={label}
              required={required.has(key)}
              style={{ marginBottom: 12 }}
            >
              <Select
                value={fieldValue}
                allowClear={!required.has(key)}
                options={prop.enum.map((opt) => ({
                  label: String(opt),
                  value: opt as string | number,
                }))}
                onChange={(next) => updateField(key, next)}
              />
            </Form.Item>
          );
        }

        if (prop.type === "boolean") {
          return (
            <Form.Item
              key={key}
              label={label}
              required={required.has(key)}
              style={{ marginBottom: 12 }}
            >
              <Switch
                checked={Boolean(fieldValue)}
                onChange={(checked) => updateField(key, checked)}
              />
            </Form.Item>
          );
        }

        if (prop.type === "number" || prop.type === "integer") {
          return (
            <Form.Item
              key={key}
              label={label}
              required={required.has(key)}
              style={{ marginBottom: 12 }}
            >
              <InputNumber
                style={{ width: "100%" }}
                value={typeof fieldValue === "number" ? fieldValue : undefined}
                precision={prop.type === "integer" ? 0 : undefined}
                onChange={(next) => updateField(key, next ?? undefined)}
              />
            </Form.Item>
          );
        }

        if (prop.type === "array" || prop.type === "object") {
          const textValue =
            fieldValue === undefined
              ? prop.type === "array"
                ? "[]"
                : "{}"
              : JSON.stringify(fieldValue, null, 2);
          return (
            <Form.Item
              key={key}
              label={label}
              required={required.has(key)}
              style={{ marginBottom: 12 }}
            >
              <Input.TextArea
                autoSize={{ minRows: 2, maxRows: 6 }}
                defaultValue={textValue}
                key={`${key}-${textValue.slice(0, 24)}`}
                onBlur={(e) => {
                  try {
                    const parsed = JSON.parse(e.target.value);
                    updateField(key, parsed);
                  } catch {
                    // Keep previous valid value until user fixes JSON
                  }
                }}
              />
            </Form.Item>
          );
        }

        return (
          <Form.Item
            key={key}
            label={label}
            required={required.has(key)}
            style={{ marginBottom: 12 }}
          >
            <Input
              value={
                typeof fieldValue === "string"
                  ? fieldValue
                  : fieldValue === undefined || fieldValue === null
                    ? ""
                    : String(fieldValue)
              }
              onChange={(e) => updateField(key, e.target.value)}
            />
          </Form.Item>
        );
      })}
    </Form>
  );
}
