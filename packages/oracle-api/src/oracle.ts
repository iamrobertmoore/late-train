// Reads the event oracle on testnet. Every call is a simulation; nothing is signed.
import { createHash } from "node:crypto";
import { Client as OracleClient } from "event-oracle-client";

export const VOID = -(2n ** 127n);
export const DEFAULT_LATE_AFTER = 300;

export interface Answer {
  subject: string;
  event_id: string;
  status: string;
  final: boolean;
  /** Seconds after the scheduled time; negative when early; null if cancelled or not final. */
  delay_seconds: number | null;
  cancelled: boolean | null;
  late: boolean | null;
  late_after_seconds: number;
  final_at: string | null;
  answer: string;
  reads: number;
  refusals: number;
  oracle: string;
  network: "stellar:testnet";
}

export interface Lookup {
  /** null when the oracle has no event with this id. */
  byId(id: Buffer): Promise<{ subject: string; status: string; reads: number; refusals: number; outcome: { value: bigint; timestamp: bigint } | null } | null>;
}

export function eventIdOf(subject: string): Buffer {
  return createHash("sha256").update(subject, "utf8").digest();
}

const SUBJECT = /^[\x21-\x7e]{1,256}$/;

/** Turns query parameters into an event id, or says what is wrong with them. */
export function parseQuery(q: Record<string, unknown>): { id: Buffer; subject?: string } | { error: string } {
  const subject = typeof q.subject === "string" ? q.subject.trim() : undefined;
  const event = typeof q.event === "string" ? q.event.trim().toLowerCase().replace(/^0x/, "") : undefined;
  if (subject) {
    if (!SUBJECT.test(subject)) return { error: "subject must be 1 to 256 printable characters, for example gb-rail:arr:<rid>:<CRS>" };
    return { id: eventIdOf(subject), subject };
  }
  if (event) {
    if (!/^[0-9a-f]{64}$/.test(event)) return { error: "event must be 64 hex characters (the SHA-256 of the subject)" };
    return { id: Buffer.from(event, "hex") };
  }
  return { error: "give ?subject=gb-rail:arr:<rid>:<CRS> or ?event=<64 hex>" };
}

export function parseLateAfter(v: unknown): number | { error: string } {
  if (v === undefined || v === "") return DEFAULT_LATE_AFTER;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 86_400) return { error: "late_after must be whole seconds between 0 and 86400" };
  return n;
}

export async function answer(lookup: Lookup, oracleId: string, id: Buffer, lateAfter: number): Promise<Answer | null> {
  const ev = await lookup.byId(id);
  if (!ev) return null;
  const o = ev.outcome;
  const cancelled = o ? o.value === VOID : null;
  const delay = o && !cancelled ? Number(o.value) : null;
  const late = delay === null ? null : delay >= lateAfter;
  let text: string;
  if (!o) text = `not final yet (oracle status ${ev.status})`;
  else if (cancelled) text = "did not run: cancelled or did not call at the station";
  else if (delay! < 0) text = `arrived ${-delay!} s early`;
  else text = `arrived ${delay} s after schedule: ${late ? "late" : "on time"} by the ${lateAfter} s line`;
  return {
    subject: ev.subject,
    event_id: id.toString("hex"),
    status: ev.status,
    final: o !== null,
    delay_seconds: delay,
    cancelled,
    late,
    late_after_seconds: lateAfter,
    final_at: o ? new Date(Number(o.timestamp) * 1000).toISOString() : null,
    answer: text,
    reads: ev.reads,
    refusals: ev.refusals,
    oracle: oracleId,
    network: "stellar:testnet",
  };
}

function isErr(r: unknown): boolean {
  const e = r as { isErr?: () => boolean };
  return !!e && typeof e.isErr === "function" && e.isErr();
}

export function chainLookup(opts: { rpcUrl: string; networkPassphrase: string; oracleId: string; readSource: string }): Lookup {
  const c = new OracleClient({ rpcUrl: opts.rpcUrl, networkPassphrase: opts.networkPassphrase, contractId: opts.oracleId, publicKey: opts.readSource });
  return {
    async byId(id) {
      const ev = (await c.event({ event: id })).result;
      if (isErr(ev)) return null;
      const [status, outcome] = await Promise.all([c.status({ event: id }), c.outcome({ event: id })]);
      const reads = ev.reads as unknown;
      return {
        subject: ev.subject,
        status: status.result.tag,
        reads: Array.isArray(reads) ? reads.length : reads instanceof Map ? reads.size : 0,
        refusals: ev.refusals,
        outcome: outcome.result ? { value: outcome.result.value, timestamp: outcome.result.timestamp } : null,
      };
    },
  };
}
