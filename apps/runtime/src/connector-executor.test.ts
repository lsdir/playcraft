import { describe, expect, it } from "vitest";
import { buildConnectorRequest } from "./connector-executor.ts";

describe("connector-executor buildConnectorRequest", () => {
  it("escapes path, query, quoted JSON strings, and unquoted JSON values safely", () => {
    const req = buildConnectorRequest(
      {
        method: "POST",
        url: "https://api.github.com/repos/{{owner}}/{{repo}}/issues",
        headers: [
          { key: "Authorization", value: "Bearer {{token}}", enabled: true },
          { key: "X-Disabled", value: "{{missing}}", enabled: false },
        ],
        query: [{ key: "tag", value: "{{tag}}", enabled: true }],
        bodyType: "json",
        body: '{"title":"{{title}}","labels":{{labels}}}',
        timeoutMs: 10_000,
      },
      {
        owner: "my org",
        repo: "play/craft",
        token: "secret-123",
        tag: "a&b=c",
        title: 'Hello "world"\nline2',
        labels: ["bug", "p1"],
      },
    );

    expect(req.url).toBe(
      "https://api.github.com/repos/my%20org/play%2Fcraft/issues?tag=a%26b%3Dc",
    );
    expect(req.headers).toEqual({ Authorization: "Bearer secret-123" });
    expect(JSON.parse(req.body ?? "{}")).toEqual({
      title: 'Hello "world"\nline2',
      labels: ["bug", "p1"],
    });
  });

  it("blocks CRLF header injection", () => {
    expect(() =>
      buildConnectorRequest(
        {
          method: "GET",
          url: "https://api.example.com/v1/items",
          headers: [{ key: "X-Token", value: "{{val}}", enabled: true }],
          query: [],
          bodyType: "none",
          body: "",
          timeoutMs: 5_000,
        },
        { val: "abc\r\nX-Evil: 1" },
      ),
    ).toThrow(/CR or LF/);
  });

  it("blocks origin change after substitution", () => {
    expect(() =>
      buildConnectorRequest(
        {
          method: "GET",
          url: "https://{{host}}/v1/items",
          headers: [],
          query: [],
          bodyType: "none",
          body: "",
          timeoutMs: 5_000,
        },
        { host: "evil.example.com" },
      ),
    ).toThrow(/Origin mismatch/);
  });
});
