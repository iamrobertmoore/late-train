/**
 * Writes src/replay/2026-12-21.json, the evening of Mon 21 Dec 2026 that the board can replay.
 *
 *   node scripts/fetch-replay-chain.ts   # once: what the chain holds (saved beside this script)
 *   node scripts/build-replay.ts         # then: join it with the keeper log and the recordings
 *
 * Inputs outside the repo (private working folder, never committed): the keeper's final state for the
 * day-one market contract, and the minute-by-minute Darwin recordings of three trains. Only the fields
 * the replay shows are kept. No key or secret is read or written.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { buildReplay, type ChainSnapshot, type KeeperState, type Poll, type Recording } from "../src/replay/build.ts";
import { STATIONS } from "../src/lib/stations.ts";

const DAY = "2026-12-21";
const here = (p: string) => new URL(p, import.meta.url);
const WORKING = here("../../../working/");

const readJson = <T>(u: URL): T => JSON.parse(readFileSync(u, "utf8")) as T;

const chain = readJson<ChainSnapshot>(here(`./replay-chain-${DAY}.json`));
const keeper = readJson<KeeperState>(new URL("keeper-v1-final-state.json", WORKING));

const recDir = new URL("recordings/", WORKING);
const recordings: Recording[] = readdirSync(recDir)
  .filter((d) => d.startsWith(DAY.replaceAll("-", "")))
  .map((d) => ({
    meta: readJson<Recording["meta"]>(new URL(`${d}/meta.json`, recDir)),
    polls: readFileSync(new URL(`${d}/polls.jsonl`, recDir), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Poll),
  }));

const data = buildReplay({ recordedOn: DAY, chain, keeper, recordings, names: { ...STATIONS } });
const out = here(`../src/replay/${DAY}.json`);
writeFileSync(out, JSON.stringify(data) + "\n");
console.log(
  `${data.markets.length} markets, ${data.watched.length} recorded trains, ${data.start}..${data.end} (${Math.round((data.end - data.start) / 60)} min); left out: ${data.left.map((l) => l.id).join(", ")}`,
);
