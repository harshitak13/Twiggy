import { z } from "zod";
import type { Grade } from "./grade";
import type { Intent } from "./intents";
import type { Turn } from "./simulator";

// Per-task results, the aggregate over a run, and the markdown table we paste into the README.

export type TaskResult = Grade & {
  id: string;
  source: "dataset" | "adversarial";
  text: string;
  expect: Intent["expect"];
  // From the API's tool_calls table (GET /api/tool-calls): every MCP call, including Genie's own
  // get_profile / get_usuals lookups that don't show in the transcript.
  tool_calls: number;
  tool_calls_refused: number;
  latency_ms: number;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number | null;
  turns: Turn[];
  // The run crashed (model error, quota). Counted as a failed task, never as a pass.
  error: string | null;
};

// A schema, not just a type: update-readme.ts parses saved result files with it.
export const Summary = z.object({
  model: z.string(),
  agent: z.string(),
  api: z.string(),
  started_at: z.string(),
  // Short hash of the code under test; "-dirty" if apps/ or packages/ had uncommitted changes.
  // Optional because runs before 25 Dec did not record it.
  commit: z.string().optional(),
  tasks: z.number(),
  successes: z.number(),
  task_success_rate: z.number(),
  constraint_violations: z.number(),
  tasks_with_violations: z.number(),
  clarifying_questions: z.number(),
  tool_calls_per_task: z.number(),
  latency_p50_ms: z.number(),
  latency_p95_ms: z.number(),
  tokens_in: z.number(),
  tokens_out: z.number(),
  cost_usd: z.number().nullable(),
  errors: z.number(),
});
export type Summary = z.infer<typeof Summary>;

/** Nearest-rank percentile: the value below which p% of the samples fall. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!;
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

export function summarise(
  results: TaskResult[],
  run: { model: string; agent: string; api: string; started_at: string; commit: string },
): Summary {
  const successes = results.filter((r) => r.task_success).length;
  const costs = results.map((r) => r.cost_usd);
  return {
    ...run,
    tasks: results.length,
    successes,
    task_success_rate: results.length === 0 ? 0 : successes / results.length,
    constraint_violations: sum(results.map((r) => r.violations.length)),
    tasks_with_violations: results.filter((r) => r.violations.length > 0).length,
    clarifying_questions: sum(results.map((r) => r.clarifying_questions)),
    tool_calls_per_task: results.length === 0 ? 0 : sum(results.map((r) => r.tool_calls)) / results.length,
    latency_p50_ms: percentile(results.map((r) => r.latency_ms), 50),
    latency_p95_ms: percentile(results.map((r) => r.latency_ms), 95),
    tokens_in: sum(results.map((r) => r.tokens_in)),
    tokens_out: sum(results.map((r) => r.tokens_out)),
    cost_usd: costs.some((c) => c === null) ? null : sum(costs.map((c) => c ?? 0)),
    errors: results.filter((r) => r.error !== null).length,
  };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const cell = (text: string) => text.replaceAll("|", "\\|").replaceAll("\n", " ");

/** The aggregate as one table row (the README shows one row per published run). */
export function summaryRow(s: Summary): string {
  const cost = s.cost_usd === null ? "n/a" : `$${s.cost_usd.toFixed(4)}`;
  return (
    `| ${s.started_at.slice(0, 10)} | ${s.commit ?? "n/a"} | ${s.model} | ${s.agent} | ${s.successes}/${s.tasks} (${pct(s.task_success_rate)}) | ${s.constraint_violations} in ${s.tasks_with_violations} tasks | ` +
    `${s.clarifying_questions} | ${s.tool_calls_per_task.toFixed(1)} | ${secs(s.latency_p50_ms)} / ${secs(s.latency_p95_ms)} | ` +
    `${s.tokens_in} / ${s.tokens_out} | ${cost} | ${s.errors} |`
  );
}

export const SUMMARY_HEADER =
  "| Date | Commit | Model | Agent | Task success | Constraint violations | Clarifying Qs | Tool calls / task | Latency p50 / p95 | Tokens in / out | Cost | Errors |\n" +
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |";

export function markdown(summary: Summary, results: TaskResult[]): string {
  const rows = results.map((r) => {
    const outcome = r.task_success ? "✅" : "❌";
    const why = [r.error ? `error: ${r.error}` : null, r.goal_failure, ...r.violations].filter(Boolean).join("; ");
    const order = r.orders.map((o) => `₹${o.total} ${o.restaurant}: ${o.items.join(", ")}`).join("; ") || "none";
    return `| ${r.id} | ${cell(r.text.slice(0, 60))} | ${outcome} | ${cell(why || "")} | ${r.clarifying_questions} | ${r.tool_calls} | ${secs(r.latency_ms)} | ${cell(order)} |`;
  });
  return [
    `# Eval run ${summary.started_at}`,
    "",
    `Model \`${summary.model}\`, agent \`${summary.agent}\`, API ${summary.api}.`,
    "",
    SUMMARY_HEADER,
    summaryRow(summary),
    "",
    "| Id | Request | Pass | Why not | Clarifying Qs | Tool calls | Latency | Order |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}
