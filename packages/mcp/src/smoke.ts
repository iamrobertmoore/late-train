// Spawns the MCP server over stdio, as an agent's client would, and calls every read
// tool against testnet. `back` is called as a dry run only when a secret is set.
// Run: pnpm --filter late-train-mcp build && pnpm --filter late-train-mcp smoke
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("./index.js", import.meta.url));
const env: Record<string, string> = {};
for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== "LATE_TRAIN_SECRET") env[k] = v;

const transport = new StdioClientTransport({ command: process.execPath, args: [entry], env, stderr: "inherit" });
const client = new Client({ name: "late-train-smoke", version: "0.1.0" });
await client.connect(transport);

const { tools } = await client.listTools();
console.log("tools:", tools.map((t) => t.name).join(", "));

let failed = 0;
async function call(name: string, args: Record<string, unknown>) {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as { type: string; text: string }[])[0]?.text ?? "";
  console.log(`\n--- ${name} ${JSON.stringify(args)}${r.isError ? " (error)" : ""}\n${text.slice(0, 1500)}`);
  return { ok: !r.isError, text };
}

const list = await call("list_markets", { limit: 5 });
if (!list.ok) failed++;
const first = list.ok ? (JSON.parse(list.text).markets[0] as { id: number; route: string; event_id: string } | undefined) : undefined;
if (first) {
  if (!(await call("market", { id: first.id })).ok) failed++;
  if (!(await call("quote", { route: first.route })).ok) failed++;
  if (!(await call("oracle_outcome", { event_id: first.event_id })).ok) failed++;
}
if (!(await call("oracle_outcome", { subject: "gb-rail:arr:000000000000000:XXX" })).ok) failed++;
if (!(await call("pool", {})).ok) failed++;
// Without a secret, back must refuse before touching the network.
const refused = await call("back", { market: 0, side: "late", stake_usdc: "0.1", dry_run: true });
if (refused.ok) failed++;

await client.close();
console.log(failed ? `\n${failed} smoke check(s) failed` : "\nsmoke: all read tools answered from testnet");
process.exit(failed ? 1 : 0);
