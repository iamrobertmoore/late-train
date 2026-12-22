/** What the oracle panel says about one event: each read, its freshness, agreement and the decision. */
import { ago, delay, hhmmss } from "./format";
import { VOID, type OracleRecord } from "./model";

export interface OracleConfig {
  maxAge: number;
  tolerance: number;
}

export interface ReporterLine {
  reporter: string;
  /** "6 min 5 s late, read 15:29:41" or "No read yet". */
  reading: string;
  state: "Fresh" | "Stale" | "Waiting" | "Counted";
}

export interface OraclePanel {
  lines: ReporterLine[];
  freshness: string;
  freshState: "Fresh" | "Stale" | "Waiting" | "Counted";
  agreement: { text: string; state: "Agrees" | "Disagrees" | "Waiting" };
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

export function oraclePanel(ev: OracleRecord, reporters: readonly string[], cfg: OracleConfig, now: number): OraclePanel {
  const status = effectiveStatus(ev, now);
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
