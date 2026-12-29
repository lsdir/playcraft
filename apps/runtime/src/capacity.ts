import { randomUUID } from "node:crypto";
import {
  DEFAULT_RUNTIME_INTERACTIVE_CONCURRENCY,
  DEFAULT_RUNTIME_MAX_CONCURRENCY,
  type PlaybookExecutorInfo,
  type RuntimeNodeSnapshot,
  type RuntimeNodeStatus,
} from "@pc/shared";
import { EXECUTOR_INFO } from "./executor.ts";

export type RuntimePoolKind = "playbooks" | "interactive";

export interface RuntimeCapacityOptions {
  readonly nodeId?: string;
  readonly executor?: PlaybookExecutorInfo;
  readonly maxConcurrency?: number;
  readonly interactiveMaxConcurrency?: number;
}

interface ActiveSlot {
  readonly pool: RuntimePoolKind;
  readonly abortController: AbortController;
  readonly startedAt: string;
}

export function normalizePositiveConcurrency(
  value: number | undefined,
  fallback: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const rounded = Math.trunc(value);
  return rounded >= 1 ? rounded : fallback;
}

/**
 * Tracks active execution slots, enforces per-pool concurrency caps,
 * manages in-flight AbortControllers for cancellation, and exposes
 * live capacity snapshots for health probes and Redis heartbeats.
 */
export class RuntimeCapacityManager {
  readonly nodeId: string;
  readonly executor: PlaybookExecutorInfo;
  readonly maxConcurrency: number;
  readonly interactiveMaxConcurrency: number;
  readonly startedAt: string;

  readonly #active = new Map<string, ActiveSlot>();
  #primaryActive = 0;
  #interactiveActive = 0;
  #draining = false;

  constructor(options: RuntimeCapacityOptions = {}) {
    this.executor = options.executor ?? EXECUTOR_INFO;
    this.nodeId =
      options.nodeId?.trim() ||
      `${this.executor.hostname}-${process.pid}-${randomUUID().slice(0, 8)}`;
    this.maxConcurrency = normalizePositiveConcurrency(
      options.maxConcurrency,
      DEFAULT_RUNTIME_MAX_CONCURRENCY,
    );
    this.interactiveMaxConcurrency = normalizePositiveConcurrency(
      options.interactiveMaxConcurrency,
      DEFAULT_RUNTIME_INTERACTIVE_CONCURRENCY,
    );
    this.startedAt = new Date().toISOString();
  }

  get activePrimaryCount(): number {
    return this.#primaryActive;
  }

  get activeInteractiveCount(): number {
    return this.#interactiveActive;
  }

  get totalActiveCount(): number {
    return this.#active.size;
  }

  get draining(): boolean {
    return this.#draining;
  }

  isSaturated(pool: RuntimePoolKind = "playbooks"): boolean {
    if (pool === "interactive") {
      return this.#interactiveActive >= this.interactiveMaxConcurrency;
    }
    return this.#primaryActive >= this.maxConcurrency;
  }

  tryAcquire(
    pool: RuntimePoolKind,
    executionId: string,
  ): AbortController | null {
    if (this.#draining) return null;
    if (this.#active.has(executionId)) return null;
    if (this.isSaturated(pool)) return null;

    const abortController = new AbortController();
    this.#active.set(executionId, {
      pool,
      abortController,
      startedAt: new Date().toISOString(),
    });
    if (pool === "interactive") {
      this.#interactiveActive += 1;
    } else {
      this.#primaryActive += 1;
    }
    return abortController;
  }

  release(executionId: string): void {
    const slot = this.#active.get(executionId);
    if (!slot) return;
    this.#active.delete(executionId);
    if (slot.pool === "interactive") {
      this.#interactiveActive = Math.max(0, this.#interactiveActive - 1);
    } else {
      this.#primaryActive = Math.max(0, this.#primaryActive - 1);
    }
  }

  cancel(executionId: string): boolean {
    const slot = this.#active.get(executionId);
    if (!slot) return false;
    slot.abortController.abort();
    return true;
  }

  beginDrain(): void {
    this.#draining = true;
  }

  abortAll(): void {
    for (const slot of this.#active.values()) {
      slot.abortController.abort();
    }
  }

  snapshot(): RuntimeNodeSnapshot {
    let status: RuntimeNodeStatus = "ready";
    if (this.#draining) {
      status = "draining";
    } else if (this.#primaryActive >= this.maxConcurrency) {
      status = "saturated";
    }

    return {
      nodeId: this.nodeId,
      hostname: this.executor.hostname,
      ...(this.executor.ip ? { ip: this.executor.ip } : {}),
      maxConcurrency: this.maxConcurrency,
      activeCount: this.#primaryActive,
      availableSlots: Math.max(0, this.maxConcurrency - this.#primaryActive),
      interactiveMaxConcurrency: this.interactiveMaxConcurrency,
      interactiveActiveCount: this.#interactiveActive,
      status,
      startedAt: this.startedAt,
      updatedAt: new Date().toISOString(),
    };
  }
}
