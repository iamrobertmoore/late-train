/**
 * Asking the site for test money, and what to say when it does not come. A testnet hiccup is tried again on its
 * own; a limit says when it lifts. Pure: the request and the clock are passed in.
 */
import { hhmm } from "./format";

export interface TopUpAnswer {
  /** The HTTP status, or 0 when there was no answer. */
  status: number;
  hash?: string;
  /** Seconds until the limit lifts, on a 429. */
  retryAfter?: number;
}

export interface TopUpDeps {
  ask(): Promise<TopUpAnswer>;
  sleep(ms: number): Promise<void>;
  /** Shown while waiting: "Testnet is busy. Trying again in 4 s…" */
  say(text: string): void;
  now(): number;
}

export type TopUp = { ok: true; hash?: string } | { ok: false; note: string };

/** Seconds to wait before the second, third and fourth tries. */
export const WAITS = [3, 6, 12] as const;

const FAUCET_WAY = "Or copy the address and ask Circle's faucet for Stellar testnet USDC.";

export async function topUp(d: TopUpDeps): Promise<TopUp> {
  for (let i = 0; ; i++) {
    const a = await d.ask();
    if (a.status === 200) return { ok: true, ...(a.hash ? { hash: a.hash } : {}) };
    if (a.status === 503) return { ok: false, note: "This copy of the site has no test money to give. Copy the address and ask Circle's faucet for Stellar testnet USDC." };
    if (a.status === 429 && a.retryAfter !== undefined) {
      return { ok: false, note: `This connection has had all the test money it can for now. Try again after ${hhmm(d.now() + a.retryAfter + 60)}. ${FAUCET_WAY}` };
    }
    // The account already holds some: nothing more to do.
    if (a.status === 429) return { ok: true };
    const wait = WAITS[i];
    if (wait === undefined) return { ok: false, note: `Testnet did not send the money after ${i + 1} tries. Your account is fine. Wait a minute and press Try again. ${FAUCET_WAY}` };
    for (let s = wait; s > 0; s--) {
      d.say(`Testnet is busy. Trying again in ${s} s…`);
      await d.sleep(1000);
    }
    d.say("Adding $0.50 of test money…");
  }
}

/** Runs `fn` again after a short wait when it fails, up to `WAITS.length` more times. */
export async function again<T>(fn: () => Promise<T>, d: Pick<TopUpDeps, "sleep" | "say">, doing: string): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const wait = WAITS[i];
      if (wait === undefined) throw err;
      for (let s = wait; s > 0; s--) {
        d.say(`Testnet is busy. Trying again in ${s} s…`);
        await d.sleep(1000);
      }
      d.say(doing);
    }
  }
}

/** The site's own top-up, over HTTP. */
export async function askSite(address: string): Promise<TopUpAnswer> {
  try {
    const r = await fetch("/api/drip", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address }) });
    const body = (await r.json().catch(() => ({}))) as { hash?: string; retryAfter?: number };
    return { status: r.status, ...(body.hash ? { hash: body.hash } : {}), ...(body.retryAfter === undefined ? {} : { retryAfter: body.retryAfter }) };
  } catch {
    return { status: 0 };
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
