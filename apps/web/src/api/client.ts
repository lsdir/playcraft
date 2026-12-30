import type { ApiErrorBody } from "@pc/shared";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  const isFormData =
    typeof FormData !== "undefined" && init.body instanceof FormData;
  if (init.body !== undefined && !isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, {
    ...init,
    headers,
    credentials: "include",
  });

  if (!response.ok) {
    let code = "REQUEST_FAILED";
    let message = `HTTP ${response.status}`;

    try {
      const data = (await response.json()) as Partial<ApiErrorBody>;
      if (data.error?.code) code = data.error.code;
      if (data.error?.message) message = data.error.message;
    } catch {
      // Fall back to generic status message when response is not JSON.
    }

    throw new ApiError(response.status, code, message);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

/**
 * Shared Server-Sent Events (SSE) POST client with uniform `ApiError` JSON
 * error parsing, `AbortSignal` propagation, and full EOF buffer flushing so
 * final events without a trailing blank line are never dropped.
 */
export async function apiSseRequest(
  path: string,
  body: Record<string, unknown>,
  onEvent: (eventName: string, data: Record<string, unknown>) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok || !response.body) {
    let code = "REQUEST_FAILED";
    let message = `HTTP ${response.status}`;
    try {
      const data = (await response.json()) as Partial<ApiErrorBody>;
      if (data.error?.code) code = data.error.code;
      if (data.error?.message) message = data.error.message;
    } catch {
      // Fall back to HTTP status text
    }
    throw new ApiError(response.status, code, message);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const processBuffer = () => {
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";
    for (const chunk of chunks) {
      let eventName = "message";
      let dataLine = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) {
          eventName = line.slice("event:".length).trim();
        } else if (line.startsWith("data:")) {
          dataLine += line.slice("data:".length).trim();
        }
      }
      if (!dataLine) continue;
      const parsed = JSON.parse(dataLine) as Record<string, unknown>;
      onEvent(eventName, parsed);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      if (buffer.trim()) {
        buffer += "\n\n";
      }
      processBuffer();
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    processBuffer();
  }
}
