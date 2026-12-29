/**
 * Writes src/replay/2026-12-21.json, the stretch of Mon 21 Dec 2026 that the board can replay.
 *
 *   node scripts/fetch-replay-chain.ts --contract market                     # once: what the chain holds
 *   node scripts/build-replay.ts --contract market --from 17:40 --to 18:55 --lead 0   # then: join it with the keeper's records
 *
 * `--contract` is a key of deployments/testnet.json (`market` is v2, `marketV1` the day-one contract) and picks
 * the snapshot beside this script. `--from` and `--to` (UK time on the day) keep the trains listed at or after
 * `from` and settled by `to`; leave them out for the whole day. The day-one replay the board played before
 * 21 Dec evening is `--contract marketV1`, whole day, default lead-in.
 *
 * Inputs that are not in the repository, all under `--records <folder>`: the keeper's state for that contract
 * (`--keeper`, what each source said for each report), the keeper's log (`--log`, when each pay-on-arrival
 * deal was released) and the minute-by-minute Darwin recordings of three trains. Only the fields the replay
 * shows are kept. No key or secret is read or written.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { buildReplay, type ChainSnapshot, type KeeperState, type Poll, type Recording, type Release } from "../src/replay/build.ts";
import { STATIONS } from "../src/lib/stations.ts";

const KEEPER: Record<string, { state: string; log?: string }> = {
  market: { state: "keeper-v2-state-2026-12-21.json", log: "keeper-v2-loop-2026-12-21.log" },
  marketV1: { state: "keeper-v1-final-state.json" },
};

const { values: args } = parseArgs({
  options: {
    contract: { type: "string", default: "market" },
    day: { type: "string", default: "2026-12-21" },
    from: { type: "string" },
    to: { type: "string" },
    /** The folder holding the keeper's files and `recordings/`. */
    records: { type: "string", default: "." },
    keeper: { type: "string" },
    log: { type: "string" },
    /** Seconds of board before the first listing (default 300); 0 opens on it, for a stretch with no recorded train to show. */
    lead: { type: "string" },
    /** Where to write; the board plays src/replay/<day>.json. */
    out: { type: "string" },
  },
});
const DAY = args.day!;
const here = (p: string) => new URL(p, import.meta.url);
const RECORDS = new URL(`${args.records}/`, `file://${process.cwd()}/`);

const readJson = <T>(u: URL): T => JSON.parse(readFileSync(u, "utf8")) as T;

/** "17:45" on the day, UK time, as unix seconds. The day is in winter, when UK time is UTC. */
function onDay(hhmm: string | undefined): number | undefined {
  if (!hhmm) return undefined;
  const m = /^(\d\d):(\d\d)$/.exec(hhmm);
  if (!m) throw new Error(`--from and --to take HH:MM, not "${hhmm}"`);
  return Date.parse(`${DAY}T${m[1]}:${m[2]}:00Z`) / 1000;
}

const chain = readJson<ChainSnapshot>(here(`./replay-chain-${DAY}-${args.contract}.json`));
const files = KEEPER[args.contract!] ?? { state: "" };
const keeperFile = args.keeper ? new URL(args.keeper, `file://${process.cwd()}/`) : new URL(files.state, RECORDS);
const keeper = existsSync(keeperFile) ? readJson<KeeperState>(keeperFile) : undefined;

// "2026-12-21T18:02:58Z release: deal 3 outcome 502s paid 0.1 USDC to the recipient GA4JS4B2, tx ec78..."
const logFile = args.log ? new URL(args.log, `file://${process.cwd()}/`) : files.log ? new URL(files.log, RECORDS) : undefined;
const releases: Release[] = [];
if (logFile && existsSync(logFile)) {
  for (const line of readFileSync(logFile, "utf8").split("\n")) {
    const m = /^(\S+Z) release: deal (\d+) .*\btx ([0-9a-f]{64})/.exec(line);
    if (m) releases.push({ deal: Number(m[2]), at: Date.parse(m[1]!) / 1000, tx: m[3]! });
  }
}

const recDir = new URL("recordings/", RECORDS);
const recordings: Recording[] = readdirSync(recDir)
  .filter((d) => d.startsWith(DAY.replaceAll("-", "")))
  .map((d) => ({
    meta: readJson<Recording["meta"]>(new URL(`${d}/meta.json`, recDir)),
    polls: readFileSync(new URL(`${d}/polls.jsonl`, recDir), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Poll),
  }));

const from = onDay(args.from);
const to = onDay(args.to);
const data = buildReplay({
  recordedOn: DAY,
  chain,
  keeper,
  recordings,
  names: { ...STATIONS },
  releases,
  ...(args.lead !== undefined ? { leadIn: Number(args.lead) } : {}),
  ...(from !== undefined || to !== undefined ? { window: { from: from ?? 0, to: to ?? Infinity } } : {}),
});
const out = args.out ? new URL(args.out, `file://${process.cwd()}/`) : here(`../src/replay/${DAY}.json`);
writeFileSync(out, JSON.stringify(data) + "\n");
const fmt = (t: number) => new Date(t * 1000).toISOString().slice(11, 16);
const prices = new Set(data.markets.map((m) => m.priceLate)).size;
console.log(
  `${args.contract}: ${data.markets.length} markets, ${prices} different prices, ${data.markets.reduce((a, m) => a + m.backs.length, 0)} backs, ${data.deals?.length ?? 0} deals, ${data.watched.length} recorded trains, ${fmt(data.start)}..${fmt(data.end)} UTC (${Math.round((data.end - data.start) / 60)} min); left out ${data.left.length}`,
);
