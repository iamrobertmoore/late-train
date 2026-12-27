/** What the oracle panel says about one event: each read, its freshness, agreement and the decision. */
import { ago, delay, hhmmss } from "./format";
import { VOID, type OracleRecord } from "./model";
import type { RefusedPair } from "./receipts";

export interface OracleConfig {
  maxAge: number;
  tolerance: number;
}

export interface ReporterLine {
  reporter: string;
  /** "6 min 5 s late, read 15:29:41" or "No read yet". */
  reading: string;
  state: "Fresh" | "Stale" | "Waiting" | "Counted" | "Refused";
}

export interface OraclePanel {
  lines: ReporterLine[];
  freshness: string;
  freshState: "Fresh" | "Stale" | "Waiting" | "Counted" | "None";
  agreement: { text: string; state: "Agrees" | "Disagrees" | "Waiting" };
  /** The transaction that turned the last pair down, once the event has ended with no answer. */
  refusedTx?: string;
  refusals: number;
  decision: { text: string; state: string };
}

function readValue(v: bigint): string {
  return v === VOID ? "Did not run" : delay(Number(v));
}

/** The status as `outcome` sees it: a proposal whose dispute window has passed is final. */
export function effectiveStatus(ev: OracleRecord, now: number): OracleRecord["status"] {
  return ev.status === "Proposed" && now >= ev.decidedAt + ev.disputeWindow ? "Final" : ev.status;
}

/** An event whose deposit has already gone back because no two reads agreed in time: nothing here is still waiting. */
function neverAgreed(ev: OracleRecord, reporters: readonly string[], cfg: OracleConfig, pair?: RefusedPair): OraclePanel {
  const [lo, hi] = pair ? [Math.min(...pair.reads.map((r) => r.value)), Math.max(...pair.reads.map((r) => r.value))] : [0, 0];
  return {
    lines: reporters.map((reporter) => {
      const read = pair?.reads.find((r) => r.reporter === reporter);
      return { reporter, reading: read ? `${delay(read.value)}, turned down` : "No read counted", state: ev.refusals > 0 ? "Refused" : "Waiting" };
    }),
    freshness: "No reads were counted",
    freshState: "None",
    agreement: { text: pair ? `Reads were ${hi - lo} s apart, limit ${cfg.tolerance} s` : `Reads never agreed within ${cfg.tolerance} s`, state: "Disagrees" },
    refusals: ev.refusals,
    decision: { text: "None. The two reads never agreed in time.", state: "No answer" },
    ...(pair ? { refusedTx: pair.hash } : {}),
  };
}

/**
 * The same event in a passenger's words, for the deposit's page: how the arrival was checked and what the checks
 * said. The full panel is one click below it.
 */
export function arrivalWords(ev: OracleRecord, reporters: readonly string[], cfg: OracleConfig, now: number, ended?: { refused?: RefusedPair }): string {
  const status = effectiveStatus(ev, now);
  const apart = cfg.tolerance % 60 === 0 ? (cfg.tolerance === 60 ? "a minute" : `${cfg.tolerance / 60} minutes`) : `${cfg.tolerance} seconds`;
  const two = reporters.length === 2 ? "two" : String(reporters.length);
  if (status === "Disputed") return "The arrival time has been questioned, so nothing is paid until that is settled.";
  if (status !== "Open") {
    if (ev.value === VOID) return `It was checked ${two === "two" ? "twice" : `${two} times`}, separately, and every check said the train did not run.`;
    const said = ev.reads.map((r) => readValue(r.value));
    const same = said.length > 0 && said.every((x) => x === said[0]);
    const what = same ? `both had it in ${said[0]}` : `one had it in ${said[0]} and the other ${said[1]}`;
    if (said.length !== 2) return `It was checked ${two} times, separately, and the checks agreed to within ${apart}: ${readValue(ev.value)}.`;
    return `It was checked twice, separately: ${what}. That is within ${apart}, so it counts${same ? "." : `, and the earlier time, ${readValue(ev.value)}, is the one used.`}`;
  }
  if (ended && ev.reads.length < reporters.length) {
    const vals = ended.refused?.reads.map((r) => r.value);
    return vals
      ? `It was checked twice, separately, and the two times were ${Math.max(...vals) - Math.min(...vals)} seconds apart. They have to be within ${apart}, so neither counted.`
      : `The ${two} separate checks never agreed to within ${apart}, so none counted.`;
  }
  const seen = ev.reads.length;
  if (seen === 0) return `When it gets in, the time is checked ${two === "two" ? "twice" : `${two} times`}, separately. Nothing is paid unless the checks agree to within ${apart}.`;
  return `${seen} of ${reporters.length} checks ${seen === 1 ? "is" : "are"} in: ${ev.reads.map((r) => readValue(r.value)).join(", ")}. Nothing is paid until they agree to within ${apart}.`;
}

export function oraclePanel(ev: OracleRecord, reporters: readonly string[], cfg: OracleConfig, now: number, ended?: { refused?: RefusedPair }): OraclePanel {
  const status = effectiveStatus(ev, now);
  if (ended && status === "Open" && ev.reads.length < reporters.length) return neverAgreed(ev, reporters, cfg, ended.refused);
  const decided = status !== "Open";
  const lines: ReporterLine[] = reporters.map((reporter) => {
    const read = ev.reads.find((r) => r.reporter === reporter);
    if (!read) return { reporter, reading: ev.refusals > 0 ? "No read accepted yet" : "No read yet", state: "Waiting" };
    const age = now - read.observedAt;
    return {
      reporter,
      reading: `${readValue(read.value)}, read ${hhmmss(read.observedAt)}`,
      state: decided ? "Counted" : age <= cfg.maxAge ? "Fresh" : "Stale",
    };
  });

  const reads = ev.reads;
  const newest = reads.reduce((n, r) => Math.max(n, r.observedAt), 0);
  const freshness =
    reads.length === 0
      ? `No reads yet. Each must be under ${cfg.maxAge} s old.`
      : decided
        ? `Reads were under ${cfg.maxAge} s old when counted`
        : `Newest read ${ago(now - newest)}, limit ${cfg.maxAge} s`;

  const freshState: OraclePanel["freshState"] = decided ? "Counted" : reads.length === 0 ? "Waiting" : now - newest <= cfg.maxAge ? "Fresh" : "Stale";

  let agreement: OraclePanel["agreement"];
  if (decided) {
    agreement = { text: `Reads agreed within ${cfg.tolerance} s`, state: "Agrees" };
  } else if (reads.length < reporters.length) {
    agreement = { text: `Needs ${reporters.length === 2 ? "both" : `all ${reporters.length}`} reads within ${cfg.tolerance} s`, state: "Waiting" };
  } else {
    const vals = reads.map((r) => r.value);
    const lo = vals.reduce((a, b) => (b < a ? b : a));
    const hi = vals.reduce((a, b) => (b > a ? b : a));
    const ok = hi - lo <= BigInt(cfg.tolerance);
    agreement = { text: `Spread ${hi - lo} s, tolerance ${cfg.tolerance} s`, state: ok ? "Agrees" : "Disagrees" };
  }

  const decision = (() => {
    switch (status) {
      case "Final":
        return { text: `${readValue(ev.value)}, written ${hhmmss(ev.decidedAt + ev.disputeWindow)}`, state: "Final" };
      case "Proposed":
        return { text: `${readValue(ev.value)}, final at ${hhmmss(ev.decidedAt + ev.disputeWindow)}`, state: "Proposed" };
      case "Disputed":
        return { text: "Frozen by a dispute until the admin rules", state: "Disputed" };
      default:
        return { text: "Written when the train arrives and the reads agree", state: "Waiting" };
    }
  })();

  return { lines, freshness, freshState, agreement, refusals: ev.refusals, decision };
}
