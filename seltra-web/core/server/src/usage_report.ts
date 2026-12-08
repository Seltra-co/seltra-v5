/**
 * Operator report: what AI cost, who and what it went on, what prompt caching saved and how long builds took.
 * Built from the usage records the gateway already writes; it holds no prompt or file content.
 * Costs are list prices from model_catalog.ts, so they can differ from the provider's invoice.
 */
import type { UsageEvent } from "./control_store.js";
import { callCostUsd, parseModelRef } from "./model_catalog.js";

export type ReportEvent = UsageEvent & { userId: string };
type Row = { key: string; calls: number; failed: number; inputTokens: number; cachedInputTokens: number; outputTokens: number; costUsd: number };

/** Targets a finished build run is measured against (seconds). */
export const SPEED_TARGETS = { firstTokenCallSeconds: 15, editP50Seconds: 120, firstBuildP50Seconds: 300, firstBuildP90Seconds: 600 };
/** A run with at least this many model calls is counted as a first build; fewer is an edit. */
const FIRST_BUILD_MIN_CALLS = 12;

const percentile = (values: number[], share: number) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)]);
};

export function usageReport(events: ReportEvent[], env: NodeJS.ProcessEnv = process.env) {
  const groups = { user: new Map<string, Row>(), project: new Map<string, Row>(), mode: new Map<string, Row>(), model: new Map<string, Row>(), provider: new Map<string, Row>() };
  const runs = new Map<string, { start: number; end: number; calls: number }>();
  let total = 0;
  let withoutCache = 0;
  for (const event of events) {
    const cost = callCostUsd(event.model, event.inputTokens, event.cachedInputTokens, event.outputTokens, env);
    total += cost;
    withoutCache += callCostUsd(event.model, event.inputTokens, 0, event.outputTokens, env);
    const keys = { user: event.userId, project: event.workspaceId, mode: event.role, model: event.model, provider: parseModelRef(event.model).provider };
    for (const [dimension, key] of Object.entries(keys) as Array<[keyof typeof groups, string]>) {
      const row = groups[dimension].get(key) ?? { key, calls: 0, failed: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: 0 };
      row.calls += 1;
      row.failed += event.ok ? 0 : 1;
      row.inputTokens += event.inputTokens;
      row.cachedInputTokens += event.cachedInputTokens;
      row.outputTokens += event.outputTokens;
      row.costUsd += cost;
      groups[dimension].set(key, row);
    }
    if (event.role !== "builder" || !event.runId) continue;
    const end = Date.parse(event.createdAt);
    const start = end - event.latencyMs;
    const run = runs.get(event.runId) ?? { start, end, calls: 0 };
    runs.set(event.runId, { start: Math.min(run.start, start), end: Math.max(run.end, end), calls: run.calls + 1 });
  }
  const seconds = (wanted: boolean) => [...runs.values()].filter((run) => run.calls >= FIRST_BUILD_MIN_CALLS === wanted).map((run) => (run.end - run.start) / 1000);
  const speed = (values: number[]) => ({ runs: values.length, p50Seconds: percentile(values, 0.5), p90Seconds: percentile(values, 0.9) });
  const top = (map: Map<string, Row>) => [...map.values()].sort((a, b) => b.costUsd - a.costUsd).slice(0, 50).map((row) => ({ ...row, costUsd: Number(row.costUsd.toFixed(4)) }));
  return {
    calls: events.length,
    costUsd: Number(total.toFixed(4)),
    cacheSavedUsd: Number((withoutCache - total).toFixed(4)),
    targets: SPEED_TARGETS,
    speed: { firstBuild: speed(seconds(true)), edit: speed(seconds(false)) },
    byUser: top(groups.user),
    byProject: top(groups.project),
    byMode: top(groups.mode),
    byModel: top(groups.model),
    byProvider: top(groups.provider),
  };
}

const escapeHtml = (value: unknown) => String(value).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function usageReportHtml(report: ReturnType<typeof usageReport>, days: number): string {
  const table = (title: string, rows: Row[]) =>
    `<h2>${title}</h2><table><tr><th>${title.replace("By ", "")}</th><th>Calls</th><th>Failed</th><th>Input</th><th>Cached</th><th>Output</th><th>Cost USD</th></tr>${rows
      .map((row) => `<tr><td>${escapeHtml(row.key)}</td><td>${row.calls}</td><td>${row.failed}</td><td>${row.inputTokens}</td><td>${row.cachedInputTokens}</td><td>${row.outputTokens}</td><td>${row.costUsd}</td></tr>`)
      .join("")}</table>`;
  const line = (name: string, speed: { runs: number; p50Seconds: number | null; p90Seconds: number | null }, target: number) =>
    `<p>${name}: ${speed.runs} runs, p50 ${speed.p50Seconds ?? "-"}s (target ${target}s), p90 ${speed.p90Seconds ?? "-"}s</p>`;
  return `<!doctype html><meta charset="utf-8"><title>Seltra AI usage</title><style>body{font:14px system-ui;margin:24px}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:4px 8px;text-align:right}td:first-child{text-align:left}</style><h1>AI usage, last ${days} days</h1><p>${report.calls} model calls, $${report.costUsd} at list price, $${report.cacheSavedUsd} saved by prompt caching.</p>${line("First builds", report.speed.firstBuild, report.targets.firstBuildP50Seconds)}${line("Edits", report.speed.edit, report.targets.editP50Seconds)}${table("By user", report.byUser)}${table("By project", report.byProject)}${table("By mode", report.byMode)}${table("By model", report.byModel)}${table("By provider", report.byProvider)}`;
}
