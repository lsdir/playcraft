import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { E2E_MOCK_CONNECTOR_PORT, E2E_MOCK_LLM_PORT } from "./constants.ts";

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

// 1. OpenAI-compatible mock LLM server (for ModelService & ctx.model E2E)
const llmServer = createServer(async (req, res) => {
  const url = (req.url ?? "/").split("?")[0] ?? "/";

  if (req.method === "GET" && url === "/health") {
    sendJson(res, 200, { ok: true, service: "mock-llm" });
    return;
  }

  if (req.method === "GET" && url === "/v1/models") {
    sendJson(res, 200, {
      object: "list",
      data: [
        {
          id: "mock-chat",
          object: "model",
          owned_by: "mock-llm",
        },
      ],
    });
    return;
  }

  if (req.method === "POST" && url === "/v1/chat/completions") {
    const raw = await readBody(req);
    let body: {
      model?: string;
      stream?: boolean;
      response_format?: { type?: string };
      messages?: Array<{ role?: string; content?: string }>;
    } = {};
    try {
      body = JSON.parse(raw) as typeof body;
    } catch {
      sendJson(res, 400, { error: { message: "Invalid JSON" } });
      return;
    }

    const userText = (body.messages ?? [])
      .map((m) => (typeof m.content === "string" ? m.content : ""))
      .join("\n");
    const wantsJson =
      body.response_format?.type === "json_schema" ||
      body.response_format?.type === "json_object" ||
      userText.includes("JSON Schema");

    let content = "mock-summary: billing urgent ticket";
    if (wantsJson) {
      content = JSON.stringify({
        category: "billing",
        urgent: true,
      });
    } else if (userText.includes("Reply with OK")) {
      content = "OK";
    }

    const base = {
      id: "chatcmpl-mock-1",
      created: Math.floor(Date.now() / 1000),
      model: body.model ?? "mock-chat",
    };
    const usage = {
      prompt_tokens: 18,
      completion_tokens: 12,
      total_tokens: 30,
    };

    if (body.stream) {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
      });
      const chunk = {
        id: base.id,
        object: "chat.completion.chunk",
        created: base.created,
        model: base.model,
        choices: [{ index: 0, delta: { content }, finish_reason: null }],
      };
      const done = {
        id: base.id,
        object: "chat.completion.chunk",
        created: base.created,
        model: base.model,
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage,
      };
      res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      res.write(`data: ${JSON.stringify(done)}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }

    sendJson(res, 200, {
      id: base.id,
      object: "chat.completion",
      created: base.created,
      model: base.model,
      choices: [
        {
          index: 0,
          message: { role: "assistant", content },
          finish_reason: "stop",
        },
      ],
      usage,
    });
    return;
  }

  sendJson(res, 404, {
    error: { message: `Unhandled mock LLM route: ${url}` },
  });
});

// 2. Target HTTP connector mock server (for ctx.connector E2E)
const connectorServer = createServer((req, res) => {
  const urlObj = new URL(
    req.url ?? "/",
    `http://127.0.0.1:${E2E_MOCK_CONNECTOR_PORT}`,
  );
  if (req.method === "GET" && urlObj.pathname === "/health") {
    sendJson(res, 200, { ok: true, service: "mock-connector" });
    return;
  }
  if (req.method === "GET" && urlObj.pathname.startsWith("/status")) {
    const target = urlObj.searchParams.get("target") ?? "default";
    sendJson(res, 200, {
      ok: true,
      target,
      region: "local-e2e",
    });
    return;
  }
  sendJson(res, 404, { ok: false, error: "Not found" });
});

llmServer.listen(E2E_MOCK_LLM_PORT, "127.0.0.1", () => {
  process.stdout.write(
    `Mock LLM server listening on http://127.0.0.1:${E2E_MOCK_LLM_PORT}\n`,
  );
});
connectorServer.listen(E2E_MOCK_CONNECTOR_PORT, "127.0.0.1", () => {
  process.stdout.write(
    `Mock connector server listening on http://127.0.0.1:${E2E_MOCK_CONNECTOR_PORT}\n`,
  );
});

const shutdown = () => {
  llmServer.close();
  connectorServer.close();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
