import {
  type DashboardConnectorMetrics,
  type DashboardExecutionMetrics,
  type DashboardExecutionSourceStat,
  type DashboardExecutionTrendPoint,
  type DashboardModelMetrics,
  type DashboardPlaybookMetrics,
  type DashboardRange,
  PLAYBOOK_EXECUTION_SOURCES,
  type PlaybookExecutionSource,
} from "@pc/shared";
import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  connectors,
  modelProviders,
  playbookInvocations,
  playbooks,
} from "../db/schema.ts";

export interface DashboardWindow {
  readonly range: DashboardRange;
  readonly from: Date;
  readonly to: Date;
  readonly previousFrom: Date;
}

export interface DashboardRepository {
  getExecutionMetrics(
    tenantId: string,
    window: DashboardWindow,
  ): Promise<DashboardExecutionMetrics>;
  getPlaybookMetrics(tenantId: string): Promise<DashboardPlaybookMetrics>;
  getConnectorMetrics(tenantId: string): Promise<DashboardConnectorMetrics>;
  getModelMetrics(tenantId: string): Promise<DashboardModelMetrics>;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export function resolveDashboardWindow(
  range: DashboardRange,
  now = new Date(),
): DashboardWindow {
  if (range === "24h") {
    const endHour = new Date(now);
    endHour.setUTCMinutes(0, 0, 0);
    const to = new Date(endHour.getTime() + HOUR_MS);
    const from = new Date(to.getTime() - 24 * HOUR_MS);
    const previousFrom = new Date(from.getTime() - 24 * HOUR_MS);
    return { range, from, to, previousFrom };
  }

  const days = range === "30d" ? 30 : 7;
  const startOfTodayUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const to = new Date(startOfTodayUtc.getTime() + DAY_MS);
  const from = new Date(to.getTime() - days * DAY_MS);
  const previousFrom = new Date(from.getTime() - days * DAY_MS);
  return { range, from, to, previousFrom };
}

function calcSuccessRate(succeeded: number, terminal: number): number | null {
  if (terminal <= 0) return null;
  return Math.round((succeeded / terminal) * 1000) / 10;
}

function formatBucketKey(date: Date, range: DashboardRange): string {
  const iso = date.toISOString();
  if (range === "24h") {
    return `${iso.slice(0, 13)}:00:00.000Z`;
  }
  return iso.slice(0, 10);
}

function buildEmptyBuckets(
  window: DashboardWindow,
): DashboardExecutionTrendPoint[] {
  const stepMs = window.range === "24h" ? HOUR_MS : DAY_MS;
  const buckets: DashboardExecutionTrendPoint[] = [];
  for (let t = window.from.getTime(); t < window.to.getTime(); t += stepMs) {
    buckets.push({
      bucket: formatBucketKey(new Date(t), window.range),
      succeeded: 0,
      failed: 0,
      cancelled: 0,
    });
  }
  return buckets;
}

function toCount(value: unknown): number {
  const num = Number(value ?? 0);
  return Number.isFinite(num) ? num : 0;
}

export class DrizzleDashboardRepository implements DashboardRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async getExecutionMetrics(
    tenantId: string,
    window: DashboardWindow,
  ): Promise<DashboardExecutionMetrics> {
    const unit = window.range === "24h" ? "hour" : "day";

    const [
      currentRows,
      prevRows,
      activeRows,
      trendRows,
      sourceRows,
      failureRows,
    ] = await Promise.all([
      this.#db
        .select({
          total: sql<number>`count(*)::int`,
          succeeded: sql<number>`count(*) filter (where ${playbookInvocations.status} = 'succeeded')::int`,
          failed: sql<number>`count(*) filter (where ${playbookInvocations.status} = 'failed')::int`,
          cancelled: sql<number>`count(*) filter (where ${playbookInvocations.status} = 'cancelled')::int`,
          avgDurationMs: sql<
            number | null
          >`round(avg(${playbookInvocations.durationMs}) filter (where ${playbookInvocations.durationMs} is not null))::int`,
        })
        .from(playbookInvocations)
        .where(
          and(
            eq(playbookInvocations.tenantId, tenantId),
            gte(playbookInvocations.createdAt, window.from),
            lt(playbookInvocations.createdAt, window.to),
          ),
        ),
      this.#db
        .select({
          total: sql<number>`count(*)::int`,
          succeeded: sql<number>`count(*) filter (where ${playbookInvocations.status} = 'succeeded')::int`,
          terminal: sql<number>`count(*) filter (where ${playbookInvocations.status} in ('succeeded', 'failed', 'cancelled'))::int`,
        })
        .from(playbookInvocations)
        .where(
          and(
            eq(playbookInvocations.tenantId, tenantId),
            gte(playbookInvocations.createdAt, window.previousFrom),
            lt(playbookInvocations.createdAt, window.from),
          ),
        ),
      this.#db
        .select({
          active: sql<number>`count(*)::int`,
        })
        .from(playbookInvocations)
        .where(
          and(
            eq(playbookInvocations.tenantId, tenantId),
            sql`${playbookInvocations.status} in ('created', 'pending', 'running', 'cancelling')`,
          ),
        ),
      this.#db
        .select({
          bucket: sql<Date>`date_trunc(${sql.raw(`'${unit}'`)}, ${playbookInvocations.createdAt} at time zone 'UTC')`,
          succeeded: sql<number>`count(*) filter (where ${playbookInvocations.status} = 'succeeded')::int`,
          failed: sql<number>`count(*) filter (where ${playbookInvocations.status} = 'failed')::int`,
          cancelled: sql<number>`count(*) filter (where ${playbookInvocations.status} = 'cancelled')::int`,
        })
        .from(playbookInvocations)
        .where(
          and(
            eq(playbookInvocations.tenantId, tenantId),
            gte(playbookInvocations.createdAt, window.from),
            lt(playbookInvocations.createdAt, window.to),
          ),
        )
        .groupBy(sql`1`)
        .orderBy(sql`1`),
      this.#db
        .select({
          source: playbookInvocations.source,
          count: sql<number>`count(*)::int`,
        })
        .from(playbookInvocations)
        .where(
          and(
            eq(playbookInvocations.tenantId, tenantId),
            gte(playbookInvocations.createdAt, window.from),
            lt(playbookInvocations.createdAt, window.to),
          ),
        )
        .groupBy(playbookInvocations.source),
      this.#db
        .select({
          id: playbookInvocations.id,
          traceId: playbookInvocations.traceId,
          playbookId: playbookInvocations.playbookId,
          playbookCode: playbooks.code,
          playbookName: playbooks.name,
          source: playbookInvocations.source,
          errorCode: playbookInvocations.errorCode,
          errorMessage: playbookInvocations.errorMessage,
          durationMs: playbookInvocations.durationMs,
          createdAt: playbookInvocations.createdAt,
        })
        .from(playbookInvocations)
        .innerJoin(playbooks, eq(playbookInvocations.playbookId, playbooks.id))
        .where(
          and(
            eq(playbookInvocations.tenantId, tenantId),
            eq(playbookInvocations.status, "failed"),
          ),
        )
        .orderBy(desc(playbookInvocations.createdAt))
        .limit(5),
    ]);

    const current = currentRows[0];
    const prev = prevRows[0];
    const total = toCount(current?.total);
    const succeeded = toCount(current?.succeeded);
    const failed = toCount(current?.failed);
    const cancelled = toCount(current?.cancelled);
    const terminal = succeeded + failed + cancelled;
    const prevTotal = toCount(prev?.total);
    const prevSucceeded = toCount(prev?.succeeded);
    const prevTerminal = toCount(prev?.terminal);

    const trendMap = new Map<string, DashboardExecutionTrendPoint>();
    for (const row of trendRows) {
      const bucketDate =
        row.bucket instanceof Date ? row.bucket : new Date(`${row.bucket}Z`);
      const key = formatBucketKey(bucketDate, window.range);
      trendMap.set(key, {
        bucket: key,
        succeeded: toCount(row.succeeded),
        failed: toCount(row.failed),
        cancelled: toCount(row.cancelled),
      });
    }

    const trend = buildEmptyBuckets(window).map(
      (empty) => trendMap.get(empty.bucket) ?? empty,
    );

    const sourceCountMap = new Map<string, number>();
    for (const row of sourceRows) {
      sourceCountMap.set(row.source, toCount(row.count));
    }
    const sources: DashboardExecutionSourceStat[] =
      PLAYBOOK_EXECUTION_SOURCES.map((source) => ({
        source,
        count: sourceCountMap.get(source) ?? 0,
      })).sort((a, b) => b.count - a.count);

    return {
      total,
      previousTotal: prevTotal,
      succeeded,
      failed,
      cancelled,
      active: toCount(activeRows[0]?.active),
      successRate: calcSuccessRate(succeeded, terminal),
      previousSuccessRate: calcSuccessRate(prevSucceeded, prevTerminal),
      avgDurationMs:
        current?.avgDurationMs === null || current?.avgDurationMs === undefined
          ? null
          : Number(current.avgDurationMs),
      trend,
      sources,
      recentFailures: failureRows.map((row) => ({
        id: row.id,
        traceId: row.traceId,
        playbookId: row.playbookId,
        playbookCode: row.playbookCode,
        playbookName: row.playbookName,
        source: (PLAYBOOK_EXECUTION_SOURCES.includes(
          row.source as PlaybookExecutionSource,
        )
          ? row.source
          : "test_run") as PlaybookExecutionSource,
        errorCode: row.errorCode,
        errorMessage: row.errorMessage,
        durationMs: row.durationMs,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async getPlaybookMetrics(
    tenantId: string,
  ): Promise<DashboardPlaybookMetrics> {
    const [countRows, recentRows] = await Promise.all([
      this.#db
        .select({
          total: sql<number>`count(*)::int`,
          published: sql<number>`count(*) filter (where ${playbooks.status} = 'published')::int`,
          draft: sql<number>`count(*) filter (where ${playbooks.status} = 'draft')::int`,
          disabled: sql<number>`count(*) filter (where ${playbooks.status} = 'disabled')::int`,
        })
        .from(playbooks)
        .where(eq(playbooks.tenantId, tenantId)),
      this.#db
        .select({
          id: playbooks.id,
          code: playbooks.code,
          name: playbooks.name,
          status: playbooks.status,
          updatedBy: playbooks.updatedBy,
          updatedAt: playbooks.updatedAt,
        })
        .from(playbooks)
        .where(eq(playbooks.tenantId, tenantId))
        .orderBy(desc(playbooks.updatedAt))
        .limit(5),
    ]);

    const counts = countRows[0];
    return {
      total: toCount(counts?.total),
      published: toCount(counts?.published),
      draft: toCount(counts?.draft),
      disabled: toCount(counts?.disabled),
      recentUpdated: recentRows.map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        status: row.status,
        updatedBy: row.updatedBy,
        updatedAt: row.updatedAt.toISOString(),
      })),
    };
  }

  async getConnectorMetrics(
    tenantId: string,
  ): Promise<DashboardConnectorMetrics> {
    const rows = await this.#db
      .select({
        total: sql<number>`count(*)::int`,
        enabled: sql<number>`count(*) filter (where ${connectors.status} = 'enabled')::int`,
        draft: sql<number>`count(*) filter (where ${connectors.status} = 'draft')::int`,
        disabled: sql<number>`count(*) filter (where ${connectors.status} = 'disabled')::int`,
      })
      .from(connectors)
      .where(eq(connectors.tenantId, tenantId));

    const counts = rows[0];
    return {
      total: toCount(counts?.total),
      enabled: toCount(counts?.enabled),
      draft: toCount(counts?.draft),
      disabled: toCount(counts?.disabled),
    };
  }

  async getModelMetrics(tenantId: string): Promise<DashboardModelMetrics> {
    const rows = await this.#db
      .select({
        enabled: modelProviders.enabled,
        models: modelProviders.models,
      })
      .from(modelProviders)
      .where(eq(modelProviders.tenantId, tenantId));

    let enabledProviderCount = 0;
    let modelCount = 0;
    for (const row of rows) {
      if (row.enabled) {
        enabledProviderCount += 1;
        modelCount += Array.isArray(row.models)
          ? row.models.filter((m) => m.enabled !== false).length
          : 0;
      }
    }

    return {
      providerCount: rows.length,
      enabledProviderCount,
      modelCount,
    };
  }
}
