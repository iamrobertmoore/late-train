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
  type Deal = { oracle: string; event: Buffer; released: boolean; amount: bigint; recipient: string; sender: string };
  const deal = (over: Partial<Deal>): Deal => ({ oracle: 'CO', event: Buffer.alloc(32, 1), released: false, amount: 1_000_000n, recipient: 'GREC', sender: 'GSND', ...over });

  const setup = (deals: Deal[], decided: (ev: Buffer) => boolean) => {
    const released: number[] = [];
    const chain = {
      dep: { market: 'CM', eventOracle: 'CO', arrivalEscrow: 'CE' },
      readEscrow: async (what: string) => {
        const id = Number(what.split(' ')[1]);
        if (id >= deals.length) throw new ContractError(2, 'Unknown', 'Error(Contract, #2)');
        return deals[id];
      },
      readOracle: async (_what: string, build: (o: unknown) => unknown) => {
        let ev: Buffer = Buffer.alloc(0);
        build({ outcome: ({ event }: { event: Buffer }) => (ev = event) });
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
    return { k, released, state };
  };

  it('releases decided deals, skips undecided and foreign ones, and moves the cursor past the released head', async () => {
    const waiting = Buffer.alloc(32, 9);
    const deals = [deal({ released: true }), deal({}), deal({ event: waiting }), deal({ oracle: 'COTHER' }), deal({})];
    const { k, released, state } = setup(deals, (ev) => !ev.equals(waiting));
    await k.release();
    expect(released).toEqual([1, 4]);
    expect(state.escrowFrom).toBe(2);
  });

  it('does nothing without an escrow in the deployment', async () => {
    const { k, released } = setup([deal({})], () => true);
    (k as unknown as { chain: { dep: { arrivalEscrow?: string } } }).chain.dep.arrivalEscrow = undefined;
    await k.release();
    expect(released).toEqual([]);
  });
});
