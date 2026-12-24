// Contract calls through the generated clients, with retries on transient RPC faults.
//
// A write is simulated, checked, signed once and then sent. If sending fails in a way that
// may be temporary, the same signed envelope is sent again (it can only land once), so a
// retry never doubles a market or a report. Only faults before signing rebuild the call.
import { Keypair, contract, rpc, scValToNative, type xdr } from '@stellar/stellar-sdk';
import { Client as OracleClient, Errors as OracleErrors } from 'event-oracle-client';
import { Client as MarketClient, Errors as MarketErrors } from 'market-client';
import { Client as EscrowClient, Errors as EscrowErrors } from 'arrival-escrow-client';
import type { Deployment } from './config.ts';
import { log } from './log.ts';

type Assembled<T> = contract.AssembledTransaction<T>;

const TRANSIENT = /-32004|queue full|timed? ?out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|socket hang up|fetch failed|network error|\b429\b|\b502\b|\b503\b|\b504\b|TRY_AGAIN_LATER|txBadSeq|tx_bad_seq|TransactionStillPending/i;

/** Text of any thrown value. RPC faults can arrive as plain objects such as `{ code: -32004, message }`. */
export function errorText(e: unknown): string {
  if (e instanceof Error) return `${e.name} ${e.message} ${String((e as { cause?: unknown }).cause ?? '')}`;
  if (e && typeof e === 'object') {
    const o = e as { code?: unknown; message?: unknown };
    if (o.code !== undefined || o.message !== undefined) return `${o.code ?? ''} ${o.message ?? ''}`.trim();
    try {
      return JSON.stringify(e);
    } catch {
      return String(e);
    }
  }
  return String(e);
}

export function isTransient(e: unknown): boolean {
  return TRANSIENT.test(errorText(e));
}

export class ContractError extends Error {
  readonly code: number;
  readonly label: string;
  constructor(code: number, label: string, raw: string) {
    super(`${label} (contract error ${code})`);
    this.code = code;
    this.label = label;
    this.cause = raw;
  }
}

/** Turns a simulation error string into a named contract error when it carries one. */
export function contractError(raw: string, errors: Record<number, { message: string }>): Error {
  const m = /Error\(Contract, #(\d+)\)/.exec(raw);
  if (m) {
    const code = Number(m[1]);
    return new ContractError(code, errors[code]?.message ?? `#${code}`, raw);
  }
  return new Error(`simulation failed: ${raw.split('\n')[0].slice(0, 300)}`);
}

export const nativeOf = (v: xdr.ScVal) => scValToNative(v) as unknown;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function withRetry<T>(what: string, fn: () => Promise<T>, tries = 6, baseMs = 2000): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries || !isTransient(e)) throw e;
      const wait = baseMs * 2 ** (i - 1);
      log(`retry ${what} in ${wait / 1000}s (${i}/${tries - 1}): ${short(e)}`);
      await sleep(wait);
    }
  }
}

export const short = (e: unknown) => (e instanceof Error ? e.message : errorText(e)).split('\n')[0].slice(0, 200);

export type Decision = 'send' | 'skip' | 'wait';

export interface WriteResult<T> {
  hash?: string;
  result: T;
  skipped?: boolean;
}

export class Chain {
  readonly dep: Deployment;
  readonly server: rpc.Server;

  constructor(dep: Deployment) {
    this.dep = dep;
    this.server = new rpc.Server(dep.rpcUrl, { allowHttp: dep.rpcUrl.startsWith('http://') });
  }

  private opts(signer?: Keypair) {
    return {
      networkPassphrase: this.dep.networkPassphrase,
      rpcUrl: this.dep.rpcUrl,
      publicKey: signer ? signer.publicKey() : this.dep.admin,
      signTransaction: signer ? contract.basicNodeSigner(signer, this.dep.networkPassphrase).signTransaction : undefined,
    };
  }

  oracle(signer?: Keypair) {
    return new OracleClient({ ...this.opts(signer), contractId: this.dep.eventOracle });
  }

  market(signer?: Keypair) {
    return new MarketClient({ ...this.opts(signer), contractId: this.dep.market });
  }

  escrow(signer?: Keypair) {
    if (!this.dep.arrivalEscrow) throw new Error('no arrivalEscrow in the deployment');
    return new EscrowClient({ ...this.opts(signer), contractId: this.dep.arrivalEscrow });
  }

  /** A read-only call: the simulated result. */
  async read<T>(what: string, build: () => Promise<Assembled<T>>, errors: Record<number, { message: string }>): Promise<T> {
    return withRetry(what, async () => {
      const tx = await build();
      const sim = tx.simulation;
      if (sim && rpc.Api.isSimulationError(sim)) throw contractError(sim.error, errors);
      return tx.result;
    });
  }

  readOracle<T>(what: string, build: (c: OracleClient) => Promise<Assembled<T>>) {
    const c = this.oracle();
    return this.read(what, () => build(c), OracleErrors);
  }

  readMarket<T>(what: string, build: (c: MarketClient) => Promise<Assembled<T>>) {
    const c = this.market();
    return this.read(what, () => build(c), MarketErrors);
  }

  /**
   * Simulates, lets `check` look at the simulated result, then signs and sends.
   * `check` may answer "wait" (simulate again shortly, for example while the ledger clock
   * catches up with a fresh read) or "skip" (do not send).
   */
  async write<T>(
    what: string,
    build: () => Promise<Assembled<T>>,
    errors: Record<number, { message: string }>,
    check: (simulated: T) => Decision = () => 'send',
    onSigned?: (hash: string) => void,
  ): Promise<WriteResult<T>> {
    let tx: Assembled<T> | undefined;
    for (let waits = 0; ; waits++) {
      tx = await withRetry(`${what} (simulate)`, async () => {
        const t = await build();
        const sim = t.simulation;
        if (sim && rpc.Api.isSimulationError(sim)) throw contractError(sim.error, errors);
        return t;
      });
      const d = check(tx.result);
      if (d === 'skip') return { result: tx.result, skipped: true };
      if (d === 'send') break;
      if (waits >= 6) return { result: tx.result, skipped: true };
      await sleep(3000);
    }
    await tx.sign();
    const signed = tx.signed!;
    const hash = signed.hash().toString('hex');
    onSigned?.(hash);
    await withRetry(`${what} (send)`, async () => {
      const r = await this.server.sendTransaction(signed);
      if (r.status === 'PENDING' || r.status === 'DUPLICATE') return;
      if (r.status === 'TRY_AGAIN_LATER') throw new Error('TRY_AGAIN_LATER');
      const code = r.errorResult?.result().switch().name ?? r.status;
      throw new Error(`send refused: ${code}`);
    });
    const resp = await this.waitFor(hash);
    const value = resp.returnValue ? tx.options.parseResultXdr(resp.returnValue as xdr.ScVal) : tx.result;
    return { hash, result: value };
  }

  /** What the network would charge to open one oracle event now, in XLM, by simulation. Nothing is sent. */
  async openCostXlm(admin: Keypair): Promise<number> {
    const c = this.oracle(admin);
    const subject = `price check ${Date.now()}`;
    const tx = await withRetry('price check', () => c.open({ subject, not_before: BigInt(Math.floor(Date.now() / 1000) + 3600), dispute_window: 0n }));
    const sim = tx.simulation;
    if (!sim || !rpc.Api.isSimulationSuccess(sim)) throw new Error('could not price an oracle event');
    return Number(sim.minResourceFee) / 1e7;
  }

  /** Where a transaction stands, by hash: its return value once it is on chain. */
  async lookup(hash: string): Promise<{ status: 'success'; returnValue?: xdr.ScVal } | { status: 'failed' | 'not-found' }> {
    const r = await withRetry(`lookup ${hash.slice(0, 8)}`, () => this.server.getTransaction(hash));
    if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) return { status: 'success', returnValue: r.returnValue };
    if (r.status === rpc.Api.GetTransactionStatus.FAILED) return { status: 'failed' };
    return { status: 'not-found' };
  }

  private async waitFor(hash: string): Promise<rpc.Api.GetSuccessfulTransactionResponse> {
    const until = Date.now() + 90_000;
    while (Date.now() < until) {
      let r: rpc.Api.GetTransactionResponse;
      try {
        r = await this.server.getTransaction(hash);
      } catch (e) {
        if (!isTransient(e)) throw e;
        await sleep(2000);
        continue;
      }
      if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) return r;
      if (r.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error(`transaction ${hash} failed on chain`);
      await sleep(2000);
    }
    throw new Error(`transaction ${hash} not seen after 90 s; check it before retrying`);
  }

  writeOracle<T>(what: string, signer: Keypair, build: (c: OracleClient) => Promise<Assembled<T>>, check?: (s: T) => Decision) {
    const c = this.oracle(signer);
    return this.write(what, () => build(c), OracleErrors, check);
  }

  writeMarket<T>(what: string, signer: Keypair, build: (c: MarketClient) => Promise<Assembled<T>>, check?: (s: T) => Decision, onSigned?: (hash: string) => void) {
    const c = this.market(signer);
    return this.write(what, () => build(c), MarketErrors, check, onSigned);
  }

  readEscrow<T>(what: string, build: (c: EscrowClient) => Promise<Assembled<T>>) {
    const c = this.escrow();
    return this.read(what, () => build(c), EscrowErrors);
  }

  writeEscrow<T>(what: string, signer: Keypair, build: (c: EscrowClient) => Promise<Assembled<T>>) {
    const c = this.escrow(signer);
    return this.write(what, () => build(c), EscrowErrors);
  }
}
