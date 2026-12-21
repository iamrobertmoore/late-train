import { describe, expect, it } from 'vitest';
import { ContractError, contractError, isTransient, short, withRetry } from '../src/chain.ts';

describe('transient faults', () => {
  it('retries the RPC queue, timeouts and connection resets, not contract errors', () => {
    expect(isTransient(new Error('jsonrpc error -32004: preflight queue full'))).toBe(true);
    expect(isTransient(new Error('The operation was aborted due to timeout'))).toBe(true);
    expect(isTransient(new Error('timed out'))).toBe(true);
    expect(isTransient(Object.assign(new Error('fetch failed'), { cause: 'ECONNRESET' }))).toBe(true);
    expect(isTransient(new Error('TRY_AGAIN_LATER'))).toBe(true);
    expect(isTransient(new Error('send refused: txBadSeq'))).toBe(true);
    expect(isTransient(new ContractError(4, 'EventExists', 'x'))).toBe(false);
    // The RPC client throws this one as a plain object.
    expect(isTransient({ code: -32004, message: 'preflight queue full; retry later' })).toBe(true);
    expect(short({ code: -32004, message: 'preflight queue full; retry later' })).toBe('-32004 preflight queue full; retry later');
  });

  it('withRetry gives up on a permanent fault at once and retries a transient one', async () => {
    let calls = 0;
    await expect(withRetry('x', async () => { calls++; throw new Error('bad'); }, 3, 1)).rejects.toThrow('bad');
    expect(calls).toBe(1);
    calls = 0;
    expect(await withRetry('x', async () => { if (++calls < 3) throw new Error('-32004 queue full'); return 7; }, 4, 1)).toBe(7);
    expect(calls).toBe(3);
  });
});

describe('contract errors', () => {
  it('names the error from the simulation text', () => {
    const e = contractError('HostError: Error(Contract, #4)\n\nEvent log...', { 4: { message: 'EventExists' } });
    expect(e).toBeInstanceOf(ContractError);
    expect((e as ContractError).label).toBe('EventExists');
    expect(contractError('HostError: Error(Budget, ExceededLimit)', {}).message).toMatch(/^simulation failed/);
  });
});
