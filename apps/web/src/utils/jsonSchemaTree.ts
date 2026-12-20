export type SchemaFieldType =
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "object"
  | "array<string>"
  | "array<number>"
  | "array<integer>"
  | "array<boolean>"
  | "array<object>";

export interface SchemaFieldNode {
  id: string;
  depth: number;
  name: string;
  type: SchemaFieldType;
  required: boolean;
  description: string;
  /** Nested fields when type === "object" or type === "array<object>" */
  children?: SchemaFieldNode[];
}

type PrimitiveSchemaType = "string" | "number" | "integer" | "boolean";

const PRIMITIVE_TYPES = new Set<PrimitiveSchemaType>([
  "string",
  "number",
  "integer",
  "boolean",
]);

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === "object" && !Array.isArray(val));
}

function resolveFieldType(def: Record<string, unknown>): SchemaFieldType {
  const raw = def.type;
  if (
    typeof raw === "string" &&
    PRIMITIVE_TYPES.has(raw as PrimitiveSchemaType)
  ) {
    return raw as PrimitiveSchemaType;
  }
  if (raw === "object") {
    return "object";
  }
  if (raw === "array") {
    const items = isPlainRecord(def.items) ? def.items : {};
    const itemType = items.type;
    if (itemType === "number") return "array<number>";
    if (itemType === "integer") return "array<integer>";
    if (itemType === "boolean") return "array<boolean>";
    if (itemType === "object" || isPlainRecord(items.properties)) {
      return "array<object>";
    }
    return "array<string>";
  }
  return "string";
}

function parseProperties(
  schema: Record<string, unknown>,
  pathPrefix: string,
  depth = 0,
): SchemaFieldNode[] {
  const props = isPlainRecord(schema.properties) ? schema.properties : {};
  const requiredSet = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter(
          (item): item is string => typeof item === "string",
        )
      : [],
  );

  const nodes: SchemaFieldNode[] = [];
  let idx = 0;
  for (const [name, rawDef] of Object.entries(props)) {
    const def = isPlainRecord(rawDef) ? rawDef : {};
    const type = resolveFieldType(def);
    const id = pathPrefix ? `${pathPrefix}.${idx}` : `row-${idx}`;
    idx += 1;
    const description =
      typeof def.description === "string" ? def.description : "";

    const node: SchemaFieldNode = {
      id,
      depth,
      name,
      type,
      required: requiredSet.has(name),
      description,
    };

    if (type === "object") {
      if (isPlainRecord(def.properties)) {
        node.children = parseProperties(def, id, depth + 1);
      } else if (
        isPlainRecord(def.additionalProperties) &&
        isPlainRecord(def.additionalProperties.properties)
      ) {
        node.children = parseProperties(
          def.additionalProperties,
          `${id}.*`,
          depth + 1,
        );
      } else {
        node.children = [];
      }
    } else if (type === "array<object>") {
      const items = isPlainRecord(def.items) ? def.items : {};
      node.children = isPlainRecord(items.properties)
        ? parseProperties(items, `${id}[]`, depth + 1)
        : [];
    }

    nodes.push(node);
  }

  return nodes;
}

export function jsonSchemaToFieldNodes(
  schema: Record<string, unknown>,
): SchemaFieldNode[] {
  return parseProperties(schema, "");
}

function buildObjectSchema(nodes: SchemaFieldNode[]): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const node of nodes) {
    const key = node.name;
    if (node.required) {
      required.push(key);
    }

    const descriptionPart =
      node.description.length > 0 ? { description: node.description } : {};

    if (node.type === "object") {
      if (node.children && node.children.length > 0) {
        const nested = buildObjectSchema(node.children);
        properties[key] = {
          type: "object",
          ...descriptionPart,
          ...(Array.isArray(nested.required) && nested.required.length > 0
            ? { required: nested.required }
            : {}),
          properties: nested.properties,
          additionalProperties: false,
        };
      } else {
        properties[key] = {
          type: "object",
          ...descriptionPart,
          properties: {},
          additionalProperties: false,
        };
      }
    } else if (node.type === "array<object>") {
      const itemSchema =
        node.children && node.children.length > 0
          ? buildObjectSchema(node.children)
          : { type: "object", properties: {}, additionalProperties: false };
      properties[key] = {
        type: "array",
        ...descriptionPart,
        items: itemSchema,
      };
    } else if (node.type.startsWith("array<")) {
      const itemType = node.type.slice(6, -1);
      properties[key] = {
        type: "array",
        ...descriptionPart,
        items: { type: itemType },
      };
    } else {
      properties[key] = {
        type: node.type,
        ...descriptionPart,
      };
    }
  }

  return {
    type: "object",
    ...(required.length > 0 ? { required } : {}),
    properties,
    additionalProperties: false,
  };
}

export function fieldNodesToJsonSchema(
  nodes: SchemaFieldNode[],
): Record<string, unknown> {
  return buildObjectSchema(nodes);
}

export function countSchemaFields(nodes: SchemaFieldNode[]): number {
  let count = 0;
  for (const node of nodes) {
    count += 1;
    if (node.children) {
      count += countSchemaFields(node.children);
    }
  }
  return count;
}

/**
 * Generate a skeleton JSON value conforming to a JSON Schema object,
 * used to pre-fill newly added test cases so users don't hand-type keys.
 */
export function buildSampleFromJsonSchema(
  schema: Record<string, unknown> | null,
): Record<string, unknown> {
  if (!schema) return {};
  const buildValue = (def: Record<string, unknown>): unknown => {
    if ("default" in def && def.default !== undefined) {
      return def.default;
    }
    const type = def.type;
    if (type === "string") return "";
    if (type === "number" || type === "integer") return 0;
    if (type === "boolean") return false;
    if (type === "array") {
      const items = isPlainRecord(def.items) ? def.items : {};
      return items.type === "object" || isPlainRecord(items.properties)
        ? [buildValue(items)]
        : [];
    }
    if (type === "object" || isPlainRecord(def.properties)) {
      const props = isPlainRecord(def.properties) ? def.properties : {};
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(props)) {
        out[k] = isPlainRecord(v) ? buildValue(v) : "";
      }
      return out;
    }
    return "";
  };
  const result = buildValue(schema);
  return isPlainRecord(result) ? result : {};
}
