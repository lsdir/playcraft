import { describe, expect, it } from "vitest";
import {
  extractPlaceholders,
  formatCurl,
  parseCurl,
  syncParamsWithConfig,
} from "./curl.ts";

describe("curl bidirectional parser/formatter", () => {
  it("parses multiline cURL with headers, query, and JSON body", () => {
    const raw = `curl -X POST 'https://api.github.com/repos/{{owner}}/{{repo}}/issues?labels=bug' \\
      -H 'Authorization: Bearer {{token}}' \\
      -H 'Content-Type: application/json' \\
      -d '{"title":"{{title}}"}'`;

    const parsed = parseCurl(raw);
    expect(parsed.method).toBe("POST");
    expect(parsed.url).toBe(
      "https://api.github.com/repos/{{owner}}/{{repo}}/issues",
    );
    expect(parsed.query).toEqual([
      { key: "labels", value: "bug", enabled: true },
    ]);
    expect(parsed.headers).toHaveLength(2);
    expect(parsed.bodyType).toBe("json");
    expect(parsed.body).toBe('{"title":"{{title}}"}');

    const formatted = formatCurl(parsed);
    expect(formatted).toContain("curl -X POST");
    expect(formatted).toContain("labels=bug");
    expect(formatted).toContain("Authorization: Bearer {{token}}");
  });

  it("rejects local @file arguments and non-http protocols", () => {
    expect(() =>
      parseCurl("curl -X POST https://example.com -d @/etc/passwd"),
    ).toThrow("FILE_ARG_NOT_ALLOWED");
    expect(() => parseCurl("curl file:///etc/passwd")).toThrow(
      "INVALID_PROTOCOL",
    );
  });

  it("extracts and preserves placeholder definitions", () => {
    const config = parseCurl(
      "curl -X POST 'https://example.com/{{path}}' -H 'X-Key: {{api_key}}' -d '{\"a\":\"{{api_key}}\"}'",
    );
    expect(extractPlaceholders(config)).toEqual(["path", "api_key"]);

    const synced = syncParamsWithConfig(config, [
      {
        name: "api_key",
        type: "string",
        required: true,
        defaultValue: "",
        description: "密钥",
      },
    ]);
    expect(synced).toEqual([
      {
        name: "path",
        type: "string",
        required: true,
        defaultValue: "",
        description: "",
      },
      {
        name: "api_key",
        type: "string",
        required: true,
        defaultValue: "",
        description: "密钥",
      },
    ]);
  });
});
