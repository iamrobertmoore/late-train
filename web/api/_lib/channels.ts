/**
 * Testnet takes one transaction per source account in each ledger. If every top-up came from the drip's own
 * account, two people signing up in the same five seconds would collide and one would wait half a minute. So
 * each top-up borrows one of these accounts to carry the transaction. It pays the network fee and nothing
 * else: the money still leaves the drip's account, on the drip's own signature.
 *
 * The keys come from the drip's key, so there is nothing more to configure, and friendbot opens an account
 * the first time it is needed.
 */
import { Keypair, hash } from "sdk17";

export const CHANNELS = 16;

export function channelKey(secret: string, i: number): Keypair {
  return Keypair.fromRawEd25519Seed(hash(new TextEncoder().encode(`late-train drip channel ${i}:${secret}`)));
}

/** Hands out channel numbers. This instance never lends one twice at once; `pick` spreads instances apart. */
export class Channels {
  readonly #busy = new Set<number>();
  constructor(
    readonly size = CHANNELS,
    private readonly pick: () => number = Math.random,
  ) {}

  /** Runs `fn` with a free channel, or with a shared one when all are out. */
  async with<T>(fn: (channel: number) => Promise<T>): Promise<T> {
    const free = [...Array(this.size).keys()].filter((i) => !this.#busy.has(i));
    const from = free.length > 0 ? free : [...Array(this.size).keys()];
    const i = from[Math.floor(this.pick() * from.length)]!;
    this.#busy.add(i);
    try {
      return await fn(i);
    } finally {
      this.#busy.delete(i);
    }
  }
}
