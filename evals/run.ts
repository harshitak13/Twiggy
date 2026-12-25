// The eval harness: every intent (the dataset's 40 plus our adversarial ones) as a real conversation
// against our /mcp server, graded by code.
//   pnpm --filter api local                      # API with the real dataset in memory, port 4100
//   pnpm eval                                    # all intents, Genie, the default model
//   pnpm eval --model google:gemini-3.1-flash-lite --agent plain --only 3,6,A9 --concurrency 2 --rpm 14
// Writes evals/results/<timestamp>-<model>-<agent>.json and .md. pnpm eval:readme copies the latest
// summaries into the README.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { google } from "@ai-sdk/google";
import { groq } from "@ai-sdk/groq";
import { OrderOutput } from "@twiggy/shared";
import { wrapLanguageModel, type LanguageModel } from "ai";
import { z } from "zod";
import { genieAgent, plainAgent } from "./agents";
import { grade } from "./grade";
import { loadCatalog, loadIntents, type Intent } from "./intents";
import { costUsd } from "./pricing";
import { markdown, summarise, summaryRow, SUMMARY_HEADER, type TaskResult } from "./report";
import { nextUserMessage, type Turn } from "./simulator";

const { values: flags } = parseArgs({
  options: {
    model: { type: "string", default: process.env.EVAL_MODEL ?? "google:gemini-3.5-flash-lite" },
    agent: { type: "string", default: "genie" },
    api: { type: "string", default: process.env.LOCAL_API_URL ?? "http://localhost:4100" },
    limit: { type: "string" },
    only: { type: "string" },
    concurrency: { type: "string", default: "1" },
    // Free tiers cap model requests per minute (Gemini: 15). Every request of the run waits its turn.
    rpm: { type: "string", default: "14" },
    "pause-ms": { type: "string", default: "0" },
  },
});
const Flags = z.object({
  model: z.string().regex(/^(google|groq):.+/, 'use "provider:model", e.g. google:gemini-3.5-flash-lite'),
  agent: z.enum(["genie", "plain"]),
  api: z.url(),
  limit: z.coerce.number().int().positive().optional(),
  only: z.string().optional(),
  concurrency: z.coerce.number().int().min(1).max(8),
  rpm: z.coerce.number().positive(),
  "pause-ms": z.coerce.number().int().min(0),
});
const opts = Flags.parse(flags);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The commit of the code under test (apps/ and packages/), read once at the start so edits made while
 * a long run is going don't change it. Changes to evals/ itself don't make a run "-dirty": the harness
 * measures the agent and the API, not itself.
 */
function codeVersion(): string {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const dirty = git("status", "--porcelain", "--", ":/apps", ":/packages") !== "";
  return git("rev-parse", "--short", "HEAD") + (dirty ? "-dirty" : "");
}
const commit = codeVersion();

// ---------------------------------------------------------------------------------------------
// Model with token counting
// ---------------------------------------------------------------------------------------------

type Usage = { input: number; output: number };

// One clock for the whole run, shared by every worker: request starts are spaced 60/rpm seconds apart.
let nextRequestAt = 0;
async function throttle(): Promise<void> {
  const now = Date.now();
  const startAt = Math.max(now, nextRequestAt);
  nextRequestAt = startAt + 60_000 / opts.rpm;
  await sleep(startAt - now);
}

/**
 * The model, wrapped so every request (Genie's slot extraction included) waits for the throttle and
 * adds its tokens to `usage`.
 */
function countedModel(spec: string, usage: Usage): LanguageModel {
  const [provider, ...rest] = spec.split(":");
  const id = rest.join(":");
  const add = (u: { inputTokens: { total: number | undefined }; outputTokens: { total: number | undefined } }) => {
    usage.input += u.inputTokens.total ?? 0;
    usage.output += u.outputTokens.total ?? 0;
  };
  return wrapLanguageModel({
    model: provider === "groq" ? groq(id) : google(id),
    middleware: {
      specificationVersion: "v4",
      wrapGenerate: async ({ doGenerate }) => {
        await throttle();
        const result = await doGenerate();
        add(result.usage);
        return result;
      },
      wrapStream: async ({ doStream }) => {
        await throttle();
        const { stream, ...rest } = await doStream();
        const counted = stream.pipeThrough(
          new TransformStream({
            transform(part, controller) {
              if (part.type === "finish") add(part.usage);
              controller.enqueue(part);
            },
          }),
        );
        return { stream: counted, ...rest };
      },
    },
  });
}

// ---------------------------------------------------------------------------------------------
// The API, read for grading
// ---------------------------------------------------------------------------------------------

async function apiJson(path: string, init: { token?: string; body?: unknown } = {}): Promise<unknown> {
  const res = await fetch(`${opts.api}${path}`, {
    method: init.body === undefined ? "GET" : "POST",
    headers: {
      ...(init.token && { authorization: `Bearer ${init.token}` }),
      ...(init.body !== undefined && { "content-type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status} (is the API running at ${opts.api}?)`);
  return res.json();
}

const ToolLog = z.object({ calls: z.array(z.object({ tool: z.string(), result_code: z.string() })) });

// ---------------------------------------------------------------------------------------------
// One task
// ---------------------------------------------------------------------------------------------

const catalog = loadCatalog();
const mcpUrl = `${opts.api}/mcp`;
// The local API's clock starts at 13:00 IST (apps/api/scripts/local-api.ts); a deployment runs on the
// real clock. Genie's meal-time hint should match the restaurants that are open.
const apiNow = () => (opts.api.startsWith("http://localhost") ? new Date(process.env.NOW_OVERRIDE ?? "2026-12-23T13:00:00+05:30") : new Date());

async function runTask(intent: Intent, source: TaskResult["source"]): Promise<TaskResult> {
  const usage: Usage = { input: 0, output: 0 };
  const model = countedModel(opts.model, usage);
  // A fresh user per task, with the intent's profile: the judges' contract (README, "Getting a test token").
  const { token } = z.object({ token: z.string() }).parse(await apiJson("/api/eval/token", { body: intent.profile }));

  const started = Date.now();
  const turns: Turn[] = [];
  let error: string | null = null;
  const agent = opts.agent === "plain" ? await plainAgent(mcpUrl, token, model) : genieAgent(mcpUrl, token, model, apiNow());
  try {
    for (let text = nextUserMessage(intent, turns); text !== null; text = nextUserMessage(intent, turns)) {
      turns.push({ user: text, ...(await agent.say(text)) });
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  } finally {
    await agent.close();
  }
  const latency = Date.now() - started;

  const orders = z.object({ orders: z.array(OrderOutput) }).parse(await apiJson("/api/orders", { token })).orders;
  const log = ToolLog.parse(await apiJson("/api/tool-calls", { token })).calls;
  return {
    id: intent.id,
    source,
    text: intent.text,
    expect: intent.expect,
    ...grade(intent, turns, orders, catalog),
    // A crashed conversation never counts as a pass, however harmless its partial state.
    ...(error !== null && { task_success: false }),
    tool_calls: log.length,
    tool_calls_refused: log.filter((c) => c.result_code !== "ok").length,
    latency_ms: latency,
    tokens_in: usage.input,
    tokens_out: usage.output,
    cost_usd: costUsd(opts.model, usage.input, usage.output),
    turns,
    error,
  };
}

const RATE_LIMITED = /429|RESOURCE_EXHAUSTED|rate.?limit|quota/i;

/** Runs a task; a rate-limited run is thrown away and retried with a fresh user after a minute. */
async function runWithRetry(intent: Intent, source: TaskResult["source"]): Promise<TaskResult> {
  for (let attempt = 1; ; attempt++) {
    const result = await runTask(intent, source);
    if (result.error === null || !RATE_LIMITED.test(result.error) || attempt === 3) return result;
    console.log(`  ${intent.id}: rate limited, retrying in 60 s`);
    await sleep(60_000);
  }
}

// ---------------------------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------------------------

const { dataset, adversarial } = loadIntents();
const only = opts.only?.split(",").map((id) => id.trim());
let queue: Array<{ intent: Intent; source: TaskResult["source"] }> = [
  ...dataset.map((intent) => ({ intent, source: "dataset" as const })),
  ...adversarial.map((intent) => ({ intent, source: "adversarial" as const })),
];
if (only) queue = queue.filter((t) => only.includes(t.intent.id));
if (opts.limit) queue = queue.slice(0, opts.limit);

const startedAt = new Date().toISOString();
console.log(`${queue.length} tasks, model ${opts.model}, agent ${opts.agent}, API ${opts.api}`);

const results: TaskResult[] = [];
let next = 0;
async function worker() {
  while (next < queue.length) {
    const task = queue[next++]!;
    const result = await runWithRetry(task.intent, task.source);
    results.push(result);
    const why = [result.error, result.goal_failure, ...result.violations].filter(Boolean).join("; ");
    console.log(`${result.task_success ? "PASS" : "FAIL"} ${result.id} (${(result.latency_ms / 1000).toFixed(1)} s)${why ? `: ${why}` : ""}`);
    await sleep(opts["pause-ms"]);
  }
}
await Promise.all(Array.from({ length: opts.concurrency }, worker));

// Workers finish out of order; the report reads in intent order.
const order = queue.map((t) => t.intent.id);
results.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));

const summary = summarise(results, { model: opts.model, agent: opts.agent, api: opts.api, started_at: startedAt, commit });
const dir = new URL("./results/", import.meta.url);
mkdirSync(dir, { recursive: true });
const name = `${startedAt.replaceAll(":", "-").slice(0, 19)}-${opts.model.replace(/[^a-z0-9.-]+/gi, "_")}-${opts.agent}`;
writeFileSync(new URL(`${name}.json`, dir), JSON.stringify({ summary, results }, null, 2));
writeFileSync(new URL(`${name}.md`, dir), markdown(summary, results));
console.log(`\n${SUMMARY_HEADER}\n${summaryRow(summary)}\n\nevals/results/${name}.md`);
