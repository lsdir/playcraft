import { type Server, createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  DEFAULT_RUNTIME_INTERACTIVE_CONCURRENCY,
  DEFAULT_RUNTIME_MAX_CONCURRENCY,
  DEFAULT_RUNTIME_MAX_TIMEOUT_MS,
  type PlaybookRuntimeHealth,
  type RuntimeNodeSnapshot,
} from "@pc/shared";
import { RuntimeQueueWorker } from "./queue-worker.ts";

export interface RuntimeHealthServerOptions {
  readonly getSnapshot?: () => RuntimeNodeSnapshot;
  readonly isHealthy?: () => boolean;
}

function sendJson(
  res: import("node:http").ServerResponse,
  statusCode: number,
  body: unknown,
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

/**
 * Lightweight health probe server for container orchestrators (K8s / Docker)
 * and local observability. Task ingestion is strictly pull-based via Redis/BullMQ.
 */
export function createRuntimeHealthServer(
  options: RuntimeHealthServerOptions = {},
): Server {
  return createServer((req, res) => {
    const url = req.url ?? "/";

    if (req.method === "GET" && url === "/health") {
      const snapshot = options.getSnapshot?.();
      const healthy = options.isHealthy ? options.isHealthy() : true;
      const health: PlaybookRuntimeHealth = {
        ok: healthy && snapshot?.status !== "draining",
        mode: "queue",
        detail: snapshot
          ? `Node ${process.version} | ${snapshot.status} (${snapshot.activeCount}/${snapshot.maxConcurrency} slots)`
          : `Node ${process.version}`,
        ...(snapshot
          ? {
              nodes: [snapshot],
              capacity: {
                onlineNodes: 1,
                totalSlots: snapshot.maxConcurrency,
                activeSlots: snapshot.activeCount,
                availableSlots: snapshot.availableSlots,
                queuedJobs: 0,
                interactiveTotalSlots: snapshot.interactiveMaxConcurrency,
                interactiveActiveSlots: snapshot.interactiveActiveCount,
                interactiveQueuedJobs: 0,
              },
            }
          : {}),
      };
      sendJson(res, health.ok ? 200 : 503, health);
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  });
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw?.trim()) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

// Start worker + health probe directly when executed as the main module
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  const redisUrl = (process.env.REDIS_URL ?? "redis://127.0.0.1:6379").trim();
  const maxConcurrency = parsePositiveInt(
    process.env.RUNTIME_MAX_CONCURRENCY,
    DEFAULT_RUNTIME_MAX_CONCURRENCY,
  );
  const interactiveMaxConcurrency = parsePositiveInt(
    process.env.RUNTIME_INTERACTIVE_CONCURRENCY,
    DEFAULT_RUNTIME_INTERACTIVE_CONCURRENCY,
  );
  const maxTimeoutMs = parsePositiveInt(
    process.env.RUNTIME_MAX_TIMEOUT_MS,
    DEFAULT_RUNTIME_MAX_TIMEOUT_MS,
  );
  const shutdownGraceMs = parsePositiveInt(
    process.env.RUNTIME_SHUTDOWN_GRACE_MS,
    30_000,
  );
  const port = parsePositiveInt(
    process.env.RUNTIME_HEALTH_PORT ?? process.env.PORT,
    4100,
  );
  const host = (process.env.HOST ?? "0.0.0.0").trim();

  const worker = new RuntimeQueueWorker({
    redisUrl,
    maxConcurrency,
    interactiveMaxConcurrency,
    maxTimeoutMs,
    shutdownGraceMs,
    onLog(level, message, data) {
      const line = data
        ? `[runtime:${level}] ${message} ${JSON.stringify(data)}\n`
        : `[runtime:${level}] ${message}\n`;
      if (level === "error") {
        process.stderr.write(line);
      } else {
        process.stdout.write(line);
      }
    },
  });

  const server = createRuntimeHealthServer({
    getSnapshot: () => worker.snapshot(),
    isHealthy: () => worker.isRedisReady(),
  });

  await worker.start();
  server.listen(port, host, () => {
    process.stdout.write(
      `Playcraft runtime worker (${worker.capacity.nodeId}, maxConcurrency=${maxConcurrency}) listening health on http://${host}:${port}/health\n`,
    );
  });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    process.stdout.write("Playcraft runtime shutting down gracefully...\n");
    await worker.close();
    server.closeIdleConnections?.();
    await new Promise<void>((resolveClose) =>
      server.close(() => resolveClose()),
    );
  };

  process.on("SIGINT", () => {
    void shutdown().finally(() => process.exit(0));
  });
  process.on("SIGTERM", () => {
    void shutdown().finally(() => process.exit(0));
  });
}
