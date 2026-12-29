import { describe, expect, it } from "vitest";
import { boardRows, toRow } from "../lib/model";
import { replayPanel } from "../ui/replaybar";
import deployment from "../../../deployments/testnet.json";
import data from "./2026-12-21.json";
import { advance, DEFAULT_SPEED, moments, parseAt, runtime, snapshotAt, SPEEDS, watchedAt } from "./timeline";
import type { ReplayData, ReplayWatched } from "./types";

const REPLAY = data as ReplayData;
const at = (hhmmss: string) => parseAt(REPLAY, hhmmss)!;

describe("the recorded evening", () => {
  it("holds real settled trains from market v2, priced from each route's record, with real stakes and a paid deal", () => {
    expect(REPLAY.market).toBe(deployment.market);
    expect(REPLAY.markets.length).toBeGreaterThanOrEqual(30);
    // Prices come from each route's seeded record, so they differ from row to row.
    expect(new Set(REPLAY.markets.map((m) => m.priceLate)).size).toBeGreaterThanOrEqual(8);
    expect(REPLAY.markets.some((m) => m.priceLate !== 5250)).toBe(true);
    expect(REPLAY.markets.flatMap((m) => m.backs).length).toBeGreaterThanOrEqual(4);
    expect(REPLAY.markets.some((m) => m.status === "SettledLate")).toBe(true);
    expect(REPLAY.markets.some((m) => m.status === "SettledOnTime")).toBe(true);
    const deal = REPLAY.deals?.[0];
    expect(deal).toMatchObject({ payee: "recipient", releaseTx: expect.stringMatching(/^[0-9a-f]{64}$/) });
    const dm = REPLAY.markets.find((m) => m.id === deal!.market)!;
    expect(deal!.releasedAt).toBeGreaterThanOrEqual(dm.settledAt);
    expect(deal!.releasedAt).toBeLessThanOrEqual(REPLAY.end);
    // About an hour and a quarter of one evening, not the whole of it.
    expect((REPLAY.end - REPLAY.start) / 60).toBeGreaterThanOrEqual(60);
    expect((REPLAY.end - REPLAY.start) / 60).toBeLessThanOrEqual(90);
    for (const m of REPLAY.markets) {
      expect(m.listTx).toMatch(/^[0-9a-f]{64}$/);
      expect(m.settleTx).toMatch(/^[0-9a-f]{64}$/);
      expect(m.reports).toHaveLength(2);
      expect(new Set(m.reports.map((r) => r.reporter)).size).toBe(2);
    }
    expect(REPLAY.title).toBe("Replay of real trains recorded on 21 Dec 2026");
  });

  it("keeps each market's own order: listed, closed, read twice, decided, settled", () => {
    for (const m of REPLAY.markets) {
      expect(m.listedAt).toBeLessThan(m.closesAt);
      expect(m.closesAt).toBeLessThanOrEqual(m.reports[0]!.at);
      expect(m.reports[0]!.at).toBeLessThanOrEqual(m.reports[1]!.at);
      expect(m.decidedAt).toBeLessThanOrEqual(m.settledAt);
      expect(m.settledAt).toBeLessThanOrEqual(REPLAY.end);
      expect(m.listedAt).toBeGreaterThanOrEqual(REPLAY.start);
    }
    const ms = moments(REPLAY);
    for (let i = 1; i < ms.length; i++) expect(ms[i]!.at).toBeGreaterThanOrEqual(ms[i - 1]!.at);
    const first = ms.find((x) => x.kind !== "watched")!;
    expect(first.kind).toBe("listed");
    expect(ms.filter((x) => x.kind === "settled")).toHaveLength(REPLAY.markets.length);
  });
});

describe("the clock", () => {
  it("runs at the chosen speed and stops at the end", () => {
    const c = { t: REPLAY.start, speed: DEFAULT_SPEED, paused: false };
    expect(advance(c, 1000, REPLAY.end).t).toBe(REPLAY.start + 20);
    expect(advance({ ...c, speed: 60 }, 1000, REPLAY.end).t).toBe(REPLAY.start + 60);
    expect(advance({ ...c, speed: 1 }, 1500, REPLAY.end).t).toBe(REPLAY.start + 1.5);
    expect(advance({ ...c, paused: true }, 5000, REPLAY.end).t).toBe(REPLAY.start);
    const end = advance(c, 10 * 60 * 1000, REPLAY.end);
    expect(end).toEqual({ t: REPLAY.end, speed: 20, paused: true });
    expect(SPEEDS).toEqual([1, 20, 60]);
    // About four minutes at the default speed: short enough to watch whole.
    expect(runtime(REPLAY, DEFAULT_SPEED)).toBeGreaterThan(90);
    expect(runtime(REPLAY, DEFAULT_SPEED)).toBeLessThanOrEqual(270);
  });

  it("reads a start time from the URL, clamped to the replay", () => {
    const day = Math.floor(REPLAY.start / 86400) * 86400;
    expect(at("18:05")).toBe(day + 18 * 3600 + 5 * 60);
    expect(at("1810")).toBe(day + 18 * 3600 + 10 * 60);
    expect(at("18:10:30")).toBe(day + 18 * 3600 + 10 * 60 + 30);
    expect(at("09:00")).toBe(REPLAY.start);
    expect(at("23:59")).toBe(REPLAY.end);
    expect(parseAt(REPLAY, "soon")).toBeUndefined();
  });
});

describe("what the board shows at a moment", () => {
  it("lists a row only once it was listed on chain", () => {
    const first = REPLAY.markets[0]!;
    expect(snapshotAt(REPLAY, first.listedAt - 1).markets.has(first.id)).toBe(false);
    expect(snapshotAt(REPLAY, first.listedAt).markets.has(first.id)).toBe(true);
    expect(snapshotAt(REPLAY, REPLAY.start - 1).markets.size).toBe(0);
    expect(snapshotAt(REPLAY, REPLAY.end).markets.size).toBe(REPLAY.markets.length);
  });

  it("lands each reporter's read at its recorded time and settles with the real outcome", () => {
    const m = REPLAY.markets.find((x) => x.status === "SettledLate")!;
    const [a, b] = m.reports as [(typeof m.reports)[0], (typeof m.reports)[0]];
    const before = snapshotAt(REPLAY, a.at - 1);
    expect(before.oracle.get(m.id)!.reads).toHaveLength(0);
    expect(toRow(before.markets.get(m.id)!, a.at - 1, before.oracle.get(m.id)).expected.tone).toBe("muted");

    const one = snapshotAt(REPLAY, a.at);
    expect(one.oracle.get(m.id)!.reads).toHaveLength(1);
    expect(one.oracle.get(m.id)!.status).toBe("Open");
    const row = toRow(one.markets.get(m.id)!, a.at, one.oracle.get(m.id));
    expect(row.expected).toEqual({ text: expect.stringMatching(/^Arr \d\d:\d\d$/), tone: "late" });
    expect(row.state).toBe("closed");

    const two = snapshotAt(REPLAY, Math.max(b.at, m.decidedAt));
    expect(two.oracle.get(m.id)!.reads).toHaveLength(2);
    expect(two.oracle.get(m.id)!.status).toBe("Final");

    const done = snapshotAt(REPLAY, m.settledAt);
    const settled = toRow(done.markets.get(m.id)!, m.settledAt, done.oracle.get(m.id));
    expect(settled.state).toBe("late");
    expect(settled.result?.text).toMatch(/^Late/);
    expect(done.index.settled.get(m.id)?.hash).toBe(m.settleTx);
    expect(snapshotAt(REPLAY, m.settledAt - 1).index.settled.has(m.id)).toBe(false);
  });

  it("pays out a backer only after the settlement, and shows a stake only after it was placed", () => {
    const m = REPLAY.markets.find((x) => x.backs.some((b) => b.side === "ontime") && x.status === "SettledOnTime")!;
    const back = m.backs[0]!;
    expect(snapshotAt(REPLAY, back.at - 1).markets.get(m.id)!.positions).toHaveLength(0);
    const after = snapshotAt(REPLAY, back.at).markets.get(m.id)!;
    expect(after.positions).toHaveLength(1);
    expect(after.staked).toBe(BigInt(back.stake));
    const done = snapshotAt(REPLAY, m.settledAt);
    expect(toRow(done.markets.get(m.id)!, m.settledAt, done.oracle.get(m.id)).result?.text).toMatch(/^On time: paid \$\d+\.\d\d$/);
  });

  it("moves the expected time of a recorded train with each read", () => {
    const sta = REPLAY.start + 600;
    const w: ReplayWatched = {
      rid: "202612217427469", headcode: "2U40", operator: "Southeastern", fromCrs: "VIC", toCrs: "GRV", from: "London Victoria", to: "Gravesend",
      std: sta - 3900, sta, agree: true, reads: 9,
      points: [
        { at: REPLAY.start - 60, eta: sta + 120 },
        { at: REPLAY.start + 120, eta: sta + 300 },
        { at: REPLAY.start + 300, eta: sta + 480 },
        { at: sta + 600, ata: sta + 559 },
      ],
    };
    const texts = new Set(w.points.map((p) => watchedAt(w, p.at)!.expected.text));
    expect(texts.size).toBeGreaterThan(2);
    const arrived = watchedAt(w, sta + 600)!;
    expect(arrived.arrived).toBe(true);
    expect(arrived.lateBy).toBe(9 * 60 + 19);
    expect(arrived.expected.tone).toBe("late");
    expect(watchedAt(w, REPLAY.start)).toBeDefined();
    expect(watchedAt(w, REPLAY.start - 61)).toBeUndefined();
  });

  it("always has something on the board while the replay runs", () => {
    for (let t = REPLAY.start; t <= REPLAY.end; t += 30) {
      const s = snapshotAt(REPLAY, t);
      const rows = [...s.markets.values()].map((m) => toRow(m, t, s.oracle.get(m.id)));
      expect(rows.length + s.watched.length).toBeGreaterThan(0);
      // A replayed market is marked as a replay by its route, so nothing renders it as live.
      for (const r of rows) expect(r.train.replay).toBe(true);
    }
    const end = snapshotAt(REPLAY, REPLAY.end);
    const { open } = boardRows([...end.markets.values()].map((m) => toRow(m, REPLAY.end, end.oracle.get(m.id))));
    expect(open).toHaveLength(0);
  }, 30_000);

  it("carries the label on every frame, at every speed, playing or paused", () => {
    for (let t = REPLAY.start; t <= REPLAY.end; t += 97) {
      for (const speed of SPEEDS) {
        for (const paused of [false, true]) {
          const bar = replayPanel(REPLAY, { t, speed, paused }).value;
          expect(bar).toContain("Replay of real trains recorded on 21 Dec 2026");
          expect(bar).toContain("Nothing here is live");
          expect(bar).not.toMatch(/href="#\/market\//);
        }
      }
    }
    expect(replayPanel(REPLAY, { t: REPLAY.end, speed: 20, paused: true }).value).toContain("Play again");
    expect(replayPanel(REPLAY, { t: REPLAY.start, speed: 60, paused: false }).value).toMatch(/data-speed="60" aria-pressed="true"/);
    expect(replayPanel(REPLAY, { t: REPLAY.start, speed: 20, paused: false }, { auto: "empty" }).value).toContain("No live train is listed right now");
    expect(replayPanel(REPLAY, { t: REPLAY.start, speed: 20, paused: false }, { auto: "down" }).value).toContain("Testnet cannot be read right now");
  });
});
