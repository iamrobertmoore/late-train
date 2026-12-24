import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import { beforeAll, describe, expect, it } from 'vitest';
import { ContractError, type Chain } from '../src/chain.ts';
import { Keeper } from '../src/keeper.ts';
import { emptyState } from '../src/state.ts';

// The keeper releases pay-on-arrival deals on its oracle once their outcome is final.
describe('releasing pay-on-arrival deals', () => {
  beforeAll(() => {
    process.env.ADMIN_SECRET ??= Keypair.random().secret();
  });
  type Deal = { oracle: string; token: string; event: Buffer; released: boolean; amount: bigint; recipient: string; sender: string; refund_at: bigint };
  const later = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const deal = (over: Partial<Deal>): Deal => ({ oracle: 'CO', token: 'USDC', refund_at: later, event: Buffer.alloc(32, 1), released: false, amount: 1_000_000n, recipient: 'GREC', sender: 'GSND', ...over });

  const setup = (deals: Deal[], decided: (ev: Buffer) => boolean) => {
    const released: number[] = [];
    const reads: number[] = [];
    const asked: string[] = [];
    const chain = {
      dep: { market: 'CM', eventOracle: 'CO', arrivalEscrow: 'CE', usdc: 'USDC' },
      readEscrow: async (what: string) => {
        const id = Number(what.split(' ')[1]);
        reads.push(id);
        if (id >= deals.length) throw new ContractError(2, 'Unknown', 'Error(Contract, #2)');
        return deals[id];
      },
      readOracle: async (_what: string, build: (o: unknown) => unknown) => {
        let ev: Buffer = Buffer.alloc(0);
        build({ outcome: ({ event }: { event: Buffer }) => (ev = event) });
        asked.push(ev.toString('hex').slice(0, 2));
        return decided(ev) ? { value: 120n, timestamp: 0n } : undefined;
      },
      writeEscrow: async (what: string) => {
        const id = Number(what.split(' ')[2]);
        released.push(id);
        deals[id].released = true;
        return { hash: `release-${id}`, result: deals[id].recipient };
      },
    } as unknown as Chain;
    const state = emptyState('CO', 'CM');
    const k = new Keeper(chain, state, join(mkdtempSync(join(tmpdir(), 'keeper-')), 's.json'), { stations: [] });
    return { k, released, state, reads, asked };
  };

  it('releases decided deals, skips undecided and foreign ones, and moves the cursor past the released head', async () => {
    const waiting = Buffer.alloc(32, 9);
    const deals = [deal({ released: true }), deal({}), deal({ event: waiting }), deal({ oracle: 'COTHER' }), deal({})];
    const { k, released, state } = setup(deals, (ev) => !ev.equals(waiting));
    await k.release();
    expect(released).toEqual([1, 4]);
    expect(state.escrowFrom).toBe(2);
  });

  it('refunds a deal with no outcome once its refund time has come, and not before', async () => {
    const past = BigInt(Math.floor(Date.now() / 1000) - 1);
    const { k, released, state } = setup([deal({ refund_at: past }), deal({})], () => false);
    await k.release();
    expect(released).toEqual([0]);
    expect(state.escrowFrom).toBe(1);
  });

  it('leaves deals in another token alone and does not read them again', async () => {
    const waiting = Buffer.alloc(32, 9);
    const { k, released, reads, asked, state } = setup([deal({ token: 'JUNK' }), deal({ oracle: 'COTHER' }), deal({ event: waiting }), deal({ event: waiting })], () => false);
    await k.release();
    await k.release();
    expect(released).toEqual([]);
    // Each deal once, then only the probe for a new one; one question to the oracle per train per pass.
    expect(reads).toEqual([0, 1, 2, 3, 4, 4]);
    expect(asked).toEqual(['09', '09']);
    expect(state.escrowFrom).toBe(2);
  });

  it('does nothing without an escrow in the deployment', async () => {
    const { k, released } = setup([deal({})], () => true);
    (k as unknown as { chain: { dep: { arrivalEscrow?: string } } }).chain.dep.arrivalEscrow = undefined;
    await k.release();
    expect(released).toEqual([]);
  });
});
