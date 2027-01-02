import type {
  ModelRef,
  PortalAgentCard,
  PortalAgentMessage,
  PortalAgentSessionSummary,
} from "@pc/shared";
import { apiRequest } from "./client.ts";

export function listPortalAgentSessions(): Promise<{
  items: PortalAgentSessionSummary[];
}> {
  return apiRequest("/api/portal-agent/sessions");
}

export function listPortalAgentMessages(sessionId?: string): Promise<{
  items: PortalAgentMessage[];
}> {
  const qs = sessionId
    ? `?${new URLSearchParams({ sessionId }).toString()}`
    : "";
  return apiRequest(`/api/portal-agent/messages${qs}`);
}

export function clearPortalAgentMessages(
  sessionId?: string,
): Promise<{ ok: true }> {
  const qs = sessionId
    ? `?${new URLSearchParams({ sessionId }).toString()}`
    : "";
  return apiRequest(`/api/portal-agent/messages${qs}`, { method: "DELETE" });
}

export interface PortalAgentStreamHandlers {
  readonly signal?: AbortSignal;
  onStatus?(status: string): void;
  onDelta?(delta: string): void;
  onCard?(card: PortalAgentCard): void;
  onDone?(message: PortalAgentMessage): void;
  onError?(error: { code: string; message: string }): void;
}

export async function streamPortalAgentChat(
  payload: { sessionId?: string; message: string; model?: ModelRef },
  handlers: PortalAgentStreamHandlers,
): Promise<void> {
  const response = await fetch("/api/portal-agent/chat/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload),
    signal: handlers.signal,
  });

  if (!response.ok || !response.body) {
    const body = (await response.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    handlers.onError?.({
      code: body?.error?.code ?? "REQUEST_FAILED",
      message: body?.error?.message ?? `HTTP ${response.status}`,
    });
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIndex = buffer.indexOf("\n\n");
    while (sepIndex >= 0) {
      const chunk = buffer.slice(0, sepIndex);
      buffer = buffer.slice(sepIndex + 2);
      sepIndex = buffer.indexOf("\n\n");

      let event = "message";
      const dataLines: string[] = [];
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) {
          event = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(dataLines.join("\n"));
      } catch {
        continue;
      }

      if (event === "status") {
        handlers.onStatus?.((parsed as { status: string }).status);
      } else if (event === "delta") {
        handlers.onDelta?.((parsed as { delta: string }).delta);
      } else if (event === "card") {
        handlers.onCard?.((parsed as { card: PortalAgentCard }).card);
      } else if (event === "done") {
        handlers.onDone?.((parsed as { message: PortalAgentMessage }).message);
      } else if (event === "error") {
        handlers.onError?.(parsed as { code: string; message: string });
      }
    }
  }
}
