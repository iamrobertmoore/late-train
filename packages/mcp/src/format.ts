import { createHash } from "node:crypto";

/** USDC on Stellar has 7 decimal places. */
export const DECIMALS = 7;
const UNIT = 10n ** BigInt(DECIMALS);

/** The oracle's "did not happen" value (i128::MIN): a cancelled train. */
export const VOID = -(2n ** 127n);

/** 19047619n -> "1.9047619" */
export function usdc(units: bigint): string {
  const neg = units < 0n;
  const abs = neg ? -units : units;
  const whole = abs / UNIT;
  const frac = (abs % UNIT).toString().padStart(DECIMALS, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}

/** "1", "0.5", 0.25 -> token units. Rejects more than 7 decimals, signs and junk. */
export function parseUsdc(amount: string | number): bigint {
  const s = typeof amount === "number" ? amount.toString() : amount.trim();
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(s);
  if (!m) throw new Error(`not a USDC amount with at most ${DECIMALS} decimals: ${JSON.stringify(amount)}`);
  return BigInt(m[1]) * UNIT + BigInt((m[2] ?? "").padEnd(DECIMALS, "0"));
}

/** Basis points as a price per 1 paid out: 5250n -> 0.525 */
export function price(bps: bigint): number {
  return Number(bps) / 10_000;
}

export function iso(seconds: bigint | number): string {
  return new Date(Number(seconds) * 1000).toISOString();
}

/** The oracle's event id is the SHA-256 of the subject string. */
export function eventIdOf(subject: string): Buffer {
  return createHash("sha256").update(subject, "utf8").digest();
}

export function hex(b: Buffer | Uint8Array): string {
  return Buffer.from(b).toString("hex");
}

/** Accepts a 64-char hex event id. */
export function parseEventId(id: string): Buffer {
  const s = id.trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{64}$/.test(s)) throw new Error("event id must be 64 hex characters (the SHA-256 of the subject)");
  return Buffer.from(s, "hex");
}

/** An oracle value in words. */
export function describeDelay(value: bigint): { cancelled: boolean; delay_seconds: number | null; text: string } {
  if (value === VOID) return { cancelled: true, delay_seconds: null, text: "did not run (cancelled or did not call)" };
  const v = Number(value);
  if (v < 0) return { cancelled: false, delay_seconds: v, text: `arrived ${fmtDuration(-v)} early` };
  if (v === 0) return { cancelled: false, delay_seconds: 0, text: "arrived on time to the second" };
  return { cancelled: false, delay_seconds: v, text: `arrived ${fmtDuration(v)} late` };
}

function fmtDuration(s: number): string {
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m ? `${m} min ${r} s` : `${r} s`;
}

/** JSON.stringify that writes bigints as strings and Buffers as hex. */
export function toJson(v: unknown): string {
  return JSON.stringify(
    v,
    (_k, x) => {
      if (typeof x === "bigint") return x.toString();
      if (x && typeof x === "object" && (x as { type?: string }).type === "Buffer" && Array.isArray((x as { data?: unknown }).data)) {
        return Buffer.from((x as { data: number[] }).data).toString("hex");
      }
      return x;
    },
    2,
  );
}
