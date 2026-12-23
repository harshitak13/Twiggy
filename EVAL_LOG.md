# Eval log

One entry per eval failure. Newest at the bottom.

<!--
## E<n>: intent <id>, <short title> (<date>)

- **Intent:** id and prompt text.
- **What went wrong:** observed behaviour vs the `expect` block.
- **Root cause:** why it happened (code, data, prompt, model).
- **Fix:** what we changed, with file references.
- **Before / after:** pass counts on the eval set, e.g. 18/25 → 21/25.
-->

## E1: MCP smoke test, refusals crashed SDK clients (24 Dec 2026)

- **Intent:** `scripts/mcp-smoke.ts` negative case "allergen add" (veg, peanut, Bengaluru, add Peanut Chikki),
  which is also the shape of the hidden allergen-trap tasks.
- **What went wrong:** expected an `isError` result with code `ALLERGEN_CONFLICT`. The SDK client threw
  `MCP error -32602: Structured content does not match the tool's output schema` instead, so the model
  would never have seen the refusal or the safe alternatives.
- **Root cause:** our refusals put `{code, message, ...}` in `structuredContent`. Once a client has called
  `listTools()`, the SDK validates `structuredContent` against the tool's success `outputSchema`, even on
  errors. Our vitest tests never called `listTools()` before the refused call, so they missed it.
- **Fix:** refusals carry the JSON in the text block only (`apps/api/src/mcp/result.ts`, DECISIONS.md D23).
  The test helper now calls `listTools()` on connect, like a real client (`apps/api/src/mcp/mcp.test.ts`).
- **Before / after:** smoke 8/11 checks (stopped at the first negative case) -> 11/11.
