// Copies the latest eval summary for each model and agent into the README, between the
// "eval-results" markers. Run after pnpm eval:  pnpm eval:readme
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { Summary, summaryRow, SUMMARY_HEADER } from "./report";

const RESULTS = new URL("./results/", import.meta.url);
const README = new URL("../README.md", import.meta.url);
const START = "<!-- eval-results:start -->";
const END = "<!-- eval-results:end -->";

const RunFile = z.object({ summary: Summary });

// File names start with the timestamp, so sorting them sorts runs oldest to newest; later runs of
// the same model and agent overwrite earlier ones in the map.
const latest = new Map<string, { file: string; summary: Summary }>();
for (const file of readdirSync(RESULTS).filter((f) => f.endsWith(".json")).sort()) {
  const parsed = RunFile.parse(JSON.parse(readFileSync(new URL(file, RESULTS), "utf8")));
  latest.set(`${parsed.summary.model} ${parsed.summary.agent}`, { file, summary: parsed.summary });
}
if (latest.size === 0) throw new Error("No results in evals/results: run pnpm eval first");

const runs = [...latest.values()];
const section = [
  START,
  SUMMARY_HEADER,
  ...runs.map((r) => summaryRow(r.summary)),
  "",
  ...runs.map((r) => `- ${r.summary.model} / ${r.summary.agent}: [${r.file.replace(".json", ".md")}](evals/results/${r.file.replace(".json", ".md")})`),
  END,
].join("\n");

const readme = readFileSync(README, "utf8");
const from = readme.indexOf(START);
const to = readme.indexOf(END);
if (from < 0 || to < 0) throw new Error(`README.md has no ${START} ... ${END} section`);
writeFileSync(README, readme.slice(0, from) + section + readme.slice(to + END.length));
console.log(`README eval results: ${runs.length} run(s)`);
