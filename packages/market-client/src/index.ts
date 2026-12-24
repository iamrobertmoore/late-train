import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}


export const networks = {
  testnet: {
    networkPassphrase: "Test SDF Network ; September 2015",
    contractId: "CAOBLTO4MM6K7JHHIICKJJMHM4FANJ74CHT4Y3IELR7W5B2NP4HCTWVF",
  }
} as const



export type Side = {tag: "Late", values: void} | {tag: "OnTime", values: void};

export const Errors = {
  1: {message:"BadParams"},
  2: {message:"UnknownMarket"},
  3: {message:"MarketClosed"},
  4: {message:"NotSettleable"},
  5: {message:"OverCap"},
  6: {message:"TooSmall"},
  7: {message:"TooManyPositions"},
  8: {message:"InsufficientShares"},
  9: {message:"InsufficientFree"},
  10: {message:"AlreadySettled"},
  11: {message:"OutcomeKnown"},
  12: {message:"NotExpired"},
  /**
   * The pool is worth nothing while shares are outstanding: a deposit would be diluted.
   */
  13: {message:"PoolEmpty"},
  14: {message:"NothingOwed"}
}


export interface Stats {
  late: u32;
  total: u32;
}


export interface Market {
  /**
 * No stakes at or after this time.
 */
closes_at: u64;
  event: Buffer;
  label: string;
  /**
 * "Late" means a delay of at least this many seconds.
 */
late_after: i128;
  /**
 * The oracle's value at settlement (seconds late, or VOID).
 */
outcome: Option<i128>;
  pays_if_late: i128;
  pays_if_on: i128;
  positions: Array<Position>;
  /**
 * Price of "late" per 1 paid out, in basis points; "on time" in `price_on_bps`.
 */
price_late_bps: i128;
  price_on_bps: i128;
  route: string;
  staked: i128;
  status: MarketStatus;
}


export interface Params {
  /**
 * Most the pool may lose on one market, in basis points of its value.
 */
cap_bps: i128;
  /**
 * Pool margin on top of the fair price, in basis points of the price.
 */
margin_bps: i128;
  /**
 * Most positions in one market (settlement pays them all in one call).
 */
max_positions: u32;
  /**
 * Smallest stake, in token units.
 */
min_stake: i128;
}








export interface Position {
  /**
 * What this position is paid if its side wins.
 */
payout: i128;
  side: Side;
  stake: i128;
  who: string;
}


export type MarketStatus = {tag: "Open", values: void} | {tag: "SettledLate", values: void} | {tag: "SettledOnTime", values: void} | {tag: "Void", values: void};

export interface Client {
  /**
   * Construct and simulate a back transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Backs `side` of `market` with `stake`. Returns what it pays if that side wins.
   */
  back: ({who, market, side, stake}: {who: string, market: u64, side: Side, stake: i128}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a list transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Lists a market on an oracle event. Prices are fixed now, from the route's record.
   * Admin only (the market opener).
   */
  list: ({event, route, label, closes_at, late_after}: {event: Buffer, route: string, label: string, closes_at: u64, late_after: i128}, options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a owed transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * What `who` can `claim`.
   */
  owed: ({who}: {who: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a claim transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pays `who` what an earlier settlement or refund could not. Anyone can call.
   */
  claim: ({who}: {who: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a close transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Stops new stakes on `market` from now. Admin only: the keeper calls it when the train's
   * live forecast moves, because the price was fixed at listing from the route's history.
   * Stakes already placed keep their price and settle as before.
   */
  close: ({market}: {market: u64}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a quote transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Prices a new market on `route` would list at, in basis points: (late, on time).
   */
  quote: ({route}: {route: string}, options?: MethodOptions) => Promise<AssembledTransaction<readonly [i128, i128]>>

  /**
   * Construct and simulate a route transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  route: ({route}: {route: string}, options?: MethodOptions) => Promise<AssembledTransaction<Stats>>

  /**
   * Construct and simulate a expire transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Refunds every stake on a market whose event never got a final outcome (no arrival
   * time ever published, or a dispute never settled), once `EXPIRE_AFTER` has passed
   * since it closed. Anyone can call. Stakes are never locked for good.
   */
  expire: ({market}: {market: u64}, options?: MethodOptions) => Promise<AssembledTransaction<MarketStatus>>

  /**
   * Construct and simulate a market transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  market: ({market}: {market: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Market>>

  /**
   * Construct and simulate a params transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  params: (options?: MethodOptions) => Promise<AssembledTransaction<Params>>

  /**
   * Construct and simulate a settle transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Settles `market` from the oracle's final outcome and pays winners. Anyone can call.
   * A winner that cannot be paid holds nobody else up: its money waits for `claim`.
   */
  settle: ({market}: {market: u64}, options?: MethodOptions) => Promise<AssembledTransaction<MarketStatus>>

  /**
   * Construct and simulate a shares transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  shares: ({who}: {who: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a deposit transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Adds `amount` to the pool for shares. A deposit is priced as if every open market goes the
   * pool's way, and a withdrawal as if none does: otherwise a deposit made after a result is
   * known, and before it settles, would take part of a gain the other providers earned.
   */
  deposit: ({from, amount}: {from: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a upgrade transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Replaces this contract's code, keeping its address and storage. Admin only.
   */
  upgrade: ({wasm_hash}: {wasm_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a reserved transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  reserved: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a withdraw transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Burns `shares` for their part of the pool's value. Money that open markets could
   * owe stays in the pool.
   */
  withdraw: ({to, shares}: {to: string, shares: i128}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a pool_value transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pool value: tokens held, less everything open markets could owe and unclaimed payouts.
   */
  pool_value: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a seed_route transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Seeds a route's punctuality record from published history. Admin only, and only
   * before the route has a record.
   */
  seed_route: ({route, late, total}: {route: string, late: u32, total: u32}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a set_params transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_params: ({params}: {params: Params}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a market_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  market_count: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a total_shares transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  total_shares: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {admin, token, oracle, params}: {admin: string, token: string, oracle: string, params: Params},
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy({admin, token, oracle, params}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAgAAAAAAAAAAAAAABFNpZGUAAAACAAAAAAAAAAAAAAAETGF0ZQAAAAAAAAAAAAAABk9uVGltZQAA",
        "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAADgAAAAAAAAAJQmFkUGFyYW1zAAAAAAAAAQAAAAAAAAANVW5rbm93bk1hcmtldAAAAAAAAAIAAAAAAAAADE1hcmtldENsb3NlZAAAAAMAAAAAAAAADU5vdFNldHRsZWFibGUAAAAAAAAEAAAAAAAAAAdPdmVyQ2FwAAAAAAUAAAAAAAAACFRvb1NtYWxsAAAABgAAAAAAAAAQVG9vTWFueVBvc2l0aW9ucwAAAAcAAAAAAAAAEkluc3VmZmljaWVudFNoYXJlcwAAAAAACAAAAAAAAAAQSW5zdWZmaWNpZW50RnJlZQAAAAkAAAAAAAAADkFscmVhZHlTZXR0bGVkAAAAAAAKAAAAAAAAAAxPdXRjb21lS25vd24AAAALAAAAAAAAAApOb3RFeHBpcmVkAAAAAAAMAAAAU1RoZSBwb29sIGlzIHdvcnRoIG5vdGhpbmcgd2hpbGUgc2hhcmVzIGFyZSBvdXRzdGFuZGluZzogYSBkZXBvc2l0IHdvdWxkIGJlIGRpbHV0ZWQuAAAAAAlQb29sRW1wdHkAAAAAAAANAAAAAAAAAAtOb3RoaW5nT3dlZAAAAAAO",
        "AAAAAQAAAAAAAAAAAAAABVN0YXRzAAAAAAAAAgAAAAAAAAAEbGF0ZQAAAAQAAAAAAAAABXRvdGFsAAAAAAAABA==",
        "AAAAAQAAAAAAAAAAAAAABk1hcmtldAAAAAAADQAAACBObyBzdGFrZXMgYXQgb3IgYWZ0ZXIgdGhpcyB0aW1lLgAAAAljbG9zZXNfYXQAAAAAAAAGAAAAAAAAAAVldmVudAAAAAAAA+4AAAAgAAAAAAAAAAVsYWJlbAAAAAAAABAAAAAzIkxhdGUiIG1lYW5zIGEgZGVsYXkgb2YgYXQgbGVhc3QgdGhpcyBtYW55IHNlY29uZHMuAAAAAApsYXRlX2FmdGVyAAAAAAALAAAAOVRoZSBvcmFjbGUncyB2YWx1ZSBhdCBzZXR0bGVtZW50IChzZWNvbmRzIGxhdGUsIG9yIFZPSUQpLgAAAAAAAAdvdXRjb21lAAAAA+gAAAALAAAAAAAAAAxwYXlzX2lmX2xhdGUAAAALAAAAAAAAAApwYXlzX2lmX29uAAAAAAALAAAAAAAAAAlwb3NpdGlvbnMAAAAAAAPqAAAH0AAAAAhQb3NpdGlvbgAAAE1QcmljZSBvZiAibGF0ZSIgcGVyIDEgcGFpZCBvdXQsIGluIGJhc2lzIHBvaW50czsgIm9uIHRpbWUiIGluIGBwcmljZV9vbl9icHNgLgAAAAAAAA5wcmljZV9sYXRlX2JwcwAAAAAACwAAAAAAAAAMcHJpY2Vfb25fYnBzAAAACwAAAAAAAAAFcm91dGUAAAAAAAAQAAAAAAAAAAZzdGFrZWQAAAAAAAsAAAAAAAAABnN0YXR1cwAAAAAH0AAAAAxNYXJrZXRTdGF0dXM=",
        "AAAAAQAAAAAAAAAAAAAABlBhcmFtcwAAAAAABAAAAENNb3N0IHRoZSBwb29sIG1heSBsb3NlIG9uIG9uZSBtYXJrZXQsIGluIGJhc2lzIHBvaW50cyBvZiBpdHMgdmFsdWUuAAAAAAdjYXBfYnBzAAAAAAsAAABDUG9vbCBtYXJnaW4gb24gdG9wIG9mIHRoZSBmYWlyIHByaWNlLCBpbiBiYXNpcyBwb2ludHMgb2YgdGhlIHByaWNlLgAAAAAKbWFyZ2luX2JwcwAAAAAACwAAAERNb3N0IHBvc2l0aW9ucyBpbiBvbmUgbWFya2V0IChzZXR0bGVtZW50IHBheXMgdGhlbSBhbGwgaW4gb25lIGNhbGwpLgAAAA1tYXhfcG9zaXRpb25zAAAAAAAABAAAAB9TbWFsbGVzdCBzdGFrZSwgaW4gdG9rZW4gdW5pdHMuAAAAAAltaW5fc3Rha2UAAAAAAAAL",
        "AAAABQAAAAAAAAAAAAAABkJhY2tlZAAAAAAAAQAAAAZiYWNrZWQAAAAAAAUAAAAAAAAABm1hcmtldAAAAAAABgAAAAEAAAAAAAAAA3dobwAAAAATAAAAAAAAAAAAAAAEc2lkZQAAB9AAAAAEU2lkZQAAAAAAAAAAAAAABXN0YWtlAAAAAAAACwAAAAAAAAAAAAAABnBheW91dAAAAAAACwAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAABkNsb3NlZAAAAAAAAQAAAAZjbG9zZWQAAAAAAAIAAAAAAAAABm1hcmtldAAAAAAABgAAAAEAAAAAAAAACWNsb3Nlc19hdAAAAAAAAAYAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAABkxpc3RlZAAAAAAAAQAAAAZsaXN0ZWQAAAAAAAQAAAAAAAAABm1hcmtldAAAAAAABgAAAAEAAAAAAAAABWV2ZW50AAAAAAAD7gAAACAAAAAAAAAAAAAAAA5wcmljZV9sYXRlX2JwcwAAAAAACwAAAAAAAAAAAAAADHByaWNlX29uX2JwcwAAAAsAAAAAAAAAAg==",
        "AAAABQAAAFxBIHBheW1lbnQgdGhhdCBmYWlsZWQgKG5vIHRydXN0bGluZSwgb3IgdGhlIGlzc3VlciBmcm96ZSB0aGUgYWNjb3VudCkuIEl0IHdhaXRzIGZvciBgY2xhaW1gLgAAAAAAAAAGVW5wYWlkAAAAAAABAAAABnVucGFpZAAAAAAAAgAAAAAAAAADd2hvAAAAABMAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAB0NsYWltZWQAAAAAAQAAAAdjbGFpbWVkAAAAAAIAAAAAAAAAA3dobwAAAAATAAAAAQAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAAB1NldHRsZWQAAAAAAQAAAAdzZXR0bGVkAAAAAAQAAAAAAAAABm1hcmtldAAAAAAABgAAAAEAAAAAAAAAB291dGNvbWUAAAAACwAAAAAAAAAAAAAABnN0YXR1cwAAAAAH0AAAAAxNYXJrZXRTdGF0dXMAAAAAAAAAAAAAAAtwb29sX3Jlc3VsdAAAAAALAAAAAAAAAAI=",
        "AAAAAQAAAAAAAAAAAAAACFBvc2l0aW9uAAAABAAAACxXaGF0IHRoaXMgcG9zaXRpb24gaXMgcGFpZCBpZiBpdHMgc2lkZSB3aW5zLgAAAAZwYXlvdXQAAAAAAAsAAAAAAAAABHNpZGUAAAfQAAAABFNpZGUAAAAAAAAABXN0YWtlAAAAAAAACwAAAAAAAAADd2hvAAAAABM=",
        "AAAABQAAAAAAAAAAAAAACUxpcXVpZGl0eQAAAAAAAAEAAAAJbGlxdWlkaXR5AAAAAAAAAwAAAAAAAAADd2hvAAAAABMAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAAAAAAZzaGFyZXMAAAAAAAsAAAAAAAAAAg==",
        "AAAAAgAAAAAAAAAAAAAADE1hcmtldFN0YXR1cwAAAAQAAAAAAAAAAAAAAARPcGVuAAAAAAAAACtUaGUgdHJhaW4gd2FzIGxhdGU6IHRoZSBsYXRlIHNpZGUgd2FzIHBhaWQuAAAAAAtTZXR0bGVkTGF0ZQAAAAAAAAAAMVRoZSB0cmFpbiB3YXMgb24gdGltZTogdGhlIG9uLXRpbWUgc2lkZSB3YXMgcGFpZC4AAAAAAAANU2V0dGxlZE9uVGltZQAAAAAAAAAAAAAqVGhlIGV2ZW50IGRpZCBub3QgaGFwcGVuOiBzdGFrZXMgcmVmdW5kZWQuAAAAAAAEVm9pZA==",
        "AAAAAAAAAE5CYWNrcyBgc2lkZWAgb2YgYG1hcmtldGAgd2l0aCBgc3Rha2VgLiBSZXR1cm5zIHdoYXQgaXQgcGF5cyBpZiB0aGF0IHNpZGUgd2lucy4AAAAAAARiYWNrAAAABAAAAAAAAAADd2hvAAAAABMAAAAAAAAABm1hcmtldAAAAAAABgAAAAAAAAAEc2lkZQAAB9AAAAAEU2lkZQAAAAAAAAAFc3Rha2UAAAAAAAALAAAAAQAAAAs=",
        "AAAAAAAAAHFMaXN0cyBhIG1hcmtldCBvbiBhbiBvcmFjbGUgZXZlbnQuIFByaWNlcyBhcmUgZml4ZWQgbm93LCBmcm9tIHRoZSByb3V0ZSdzIHJlY29yZC4KQWRtaW4gb25seSAodGhlIG1hcmtldCBvcGVuZXIpLgAAAAAAAARsaXN0AAAABQAAAAAAAAAFZXZlbnQAAAAAAAPuAAAAIAAAAAAAAAAFcm91dGUAAAAAAAAQAAAAAAAAAAVsYWJlbAAAAAAAABAAAAAAAAAACWNsb3Nlc19hdAAAAAAAAAYAAAAAAAAACmxhdGVfYWZ0ZXIAAAAAAAsAAAABAAAABg==",
        "AAAAAAAAABdXaGF0IGB3aG9gIGNhbiBgY2xhaW1gLgAAAAAEb3dlZAAAAAEAAAAAAAAAA3dobwAAAAATAAAAAQAAAAs=",
        "AAAAAAAAAEtQYXlzIGB3aG9gIHdoYXQgYW4gZWFybGllciBzZXR0bGVtZW50IG9yIHJlZnVuZCBjb3VsZCBub3QuIEFueW9uZSBjYW4gY2FsbC4AAAAABWNsYWltAAAAAAAAAQAAAAAAAAADd2hvAAAAABMAAAABAAAACw==",
        "AAAAAAAAAOpTdG9wcyBuZXcgc3Rha2VzIG9uIGBtYXJrZXRgIGZyb20gbm93LiBBZG1pbiBvbmx5OiB0aGUga2VlcGVyIGNhbGxzIGl0IHdoZW4gdGhlIHRyYWluJ3MKbGl2ZSBmb3JlY2FzdCBtb3ZlcywgYmVjYXVzZSB0aGUgcHJpY2Ugd2FzIGZpeGVkIGF0IGxpc3RpbmcgZnJvbSB0aGUgcm91dGUncyBoaXN0b3J5LgpTdGFrZXMgYWxyZWFkeSBwbGFjZWQga2VlcCB0aGVpciBwcmljZSBhbmQgc2V0dGxlIGFzIGJlZm9yZS4AAAAAAAVjbG9zZQAAAAAAAAEAAAAAAAAABm1hcmtldAAAAAAABgAAAAA=",
        "AAAAAAAAAE9QcmljZXMgYSBuZXcgbWFya2V0IG9uIGByb3V0ZWAgd291bGQgbGlzdCBhdCwgaW4gYmFzaXMgcG9pbnRzOiAobGF0ZSwgb24gdGltZSkuAAAAAAVxdW90ZQAAAAAAAAEAAAAAAAAABXJvdXRlAAAAAAAAEAAAAAEAAAPtAAAAAgAAAAsAAAAL",
        "AAAAAAAAAAAAAAAFcm91dGUAAAAAAAABAAAAAAAAAAVyb3V0ZQAAAAAAABAAAAABAAAH0AAAAAVTdGF0cwAAAA==",
        "AAAAAAAAAOZSZWZ1bmRzIGV2ZXJ5IHN0YWtlIG9uIGEgbWFya2V0IHdob3NlIGV2ZW50IG5ldmVyIGdvdCBhIGZpbmFsIG91dGNvbWUgKG5vIGFycml2YWwKdGltZSBldmVyIHB1Ymxpc2hlZCwgb3IgYSBkaXNwdXRlIG5ldmVyIHNldHRsZWQpLCBvbmNlIGBFWFBJUkVfQUZURVJgIGhhcyBwYXNzZWQKc2luY2UgaXQgY2xvc2VkLiBBbnlvbmUgY2FuIGNhbGwuIFN0YWtlcyBhcmUgbmV2ZXIgbG9ja2VkIGZvciBnb29kLgAAAAAABmV4cGlyZQAAAAAAAQAAAAAAAAAGbWFya2V0AAAAAAAGAAAAAQAAB9AAAAAMTWFya2V0U3RhdHVz",
        "AAAAAAAAAAAAAAAGbWFya2V0AAAAAAABAAAAAAAAAAZtYXJrZXQAAAAAAAYAAAABAAAH0AAAAAZNYXJrZXQAAA==",
        "AAAAAAAAAAAAAAAGcGFyYW1zAAAAAAAAAAAAAQAAB9AAAAAGUGFyYW1zAAA=",
        "AAAAAAAAAKNTZXR0bGVzIGBtYXJrZXRgIGZyb20gdGhlIG9yYWNsZSdzIGZpbmFsIG91dGNvbWUgYW5kIHBheXMgd2lubmVycy4gQW55b25lIGNhbiBjYWxsLgpBIHdpbm5lciB0aGF0IGNhbm5vdCBiZSBwYWlkIGhvbGRzIG5vYm9keSBlbHNlIHVwOiBpdHMgbW9uZXkgd2FpdHMgZm9yIGBjbGFpbWAuAAAAAAZzZXR0bGUAAAAAAAEAAAAAAAAABm1hcmtldAAAAAAABgAAAAEAAAfQAAAADE1hcmtldFN0YXR1cw==",
        "AAAAAAAAAAAAAAAGc2hhcmVzAAAAAAABAAAAAAAAAAN3aG8AAAAAEwAAAAEAAAAL",
        "AAAAAAAAAQdBZGRzIGBhbW91bnRgIHRvIHRoZSBwb29sIGZvciBzaGFyZXMuIEEgZGVwb3NpdCBpcyBwcmljZWQgYXMgaWYgZXZlcnkgb3BlbiBtYXJrZXQgZ29lcyB0aGUKcG9vbCdzIHdheSwgYW5kIGEgd2l0aGRyYXdhbCBhcyBpZiBub25lIGRvZXM6IG90aGVyd2lzZSBhIGRlcG9zaXQgbWFkZSBhZnRlciBhIHJlc3VsdCBpcwprbm93biwgYW5kIGJlZm9yZSBpdCBzZXR0bGVzLCB3b3VsZCB0YWtlIHBhcnQgb2YgYSBnYWluIHRoZSBvdGhlciBwcm92aWRlcnMgZWFybmVkLgAAAAAHZGVwb3NpdAAAAAACAAAAAAAAAARmcm9tAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAAAs=",
        "AAAAAAAAAEtSZXBsYWNlcyB0aGlzIGNvbnRyYWN0J3MgY29kZSwga2VlcGluZyBpdHMgYWRkcmVzcyBhbmQgc3RvcmFnZS4gQWRtaW4gb25seS4AAAAAB3VwZ3JhZGUAAAAAAQAAAAAAAAAJd2FzbV9oYXNoAAAAAAAD7gAAACAAAAAA",
        "AAAAAAAAAAAAAAAIcmVzZXJ2ZWQAAAAAAAAAAQAAAAs=",
        "AAAAAAAAAGdCdXJucyBgc2hhcmVzYCBmb3IgdGhlaXIgcGFydCBvZiB0aGUgcG9vbCdzIHZhbHVlLiBNb25leSB0aGF0IG9wZW4gbWFya2V0cyBjb3VsZApvd2Ugc3RheXMgaW4gdGhlIHBvb2wuAAAAAAh3aXRoZHJhdwAAAAIAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAZzaGFyZXMAAAAAAAsAAAABAAAACw==",
        "AAAAAAAAAFZQb29sIHZhbHVlOiB0b2tlbnMgaGVsZCwgbGVzcyBldmVyeXRoaW5nIG9wZW4gbWFya2V0cyBjb3VsZCBvd2UgYW5kIHVuY2xhaW1lZCBwYXlvdXRzLgAAAAAACnBvb2xfdmFsdWUAAAAAAAAAAAABAAAACw==",
        "AAAAAAAAAG5TZWVkcyBhIHJvdXRlJ3MgcHVuY3R1YWxpdHkgcmVjb3JkIGZyb20gcHVibGlzaGVkIGhpc3RvcnkuIEFkbWluIG9ubHksIGFuZCBvbmx5CmJlZm9yZSB0aGUgcm91dGUgaGFzIGEgcmVjb3JkLgAAAAAACnNlZWRfcm91dGUAAAAAAAMAAAAAAAAABXJvdXRlAAAAAAAAEAAAAAAAAAAEbGF0ZQAAAAQAAAAAAAAABXRvdGFsAAAAAAAABAAAAAA=",
        "AAAAAAAAAAAAAAAKc2V0X3BhcmFtcwAAAAAAAQAAAAAAAAAGcGFyYW1zAAAAAAfQAAAABlBhcmFtcwAAAAAAAA==",
        "AAAAAAAAAAAAAAAMbWFya2V0X2NvdW50AAAAAAAAAAEAAAAG",
        "AAAAAAAAAAAAAAAMdG90YWxfc2hhcmVzAAAAAAAAAAEAAAAL",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAQAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAZvcmFjbGUAAAAAABMAAAAAAAAABnBhcmFtcwAAAAAH0AAAAAZQYXJhbXMAAAAAAAA=" ]),
      options
    )
  }
  public readonly fromJSON = {
    back: this.txFromJSON<i128>,
        list: this.txFromJSON<u64>,
        owed: this.txFromJSON<i128>,
        claim: this.txFromJSON<i128>,
        close: this.txFromJSON<null>,
        quote: this.txFromJSON<readonly [i128, i128]>,
        route: this.txFromJSON<Stats>,
        expire: this.txFromJSON<MarketStatus>,
        market: this.txFromJSON<Market>,
        params: this.txFromJSON<Params>,
        settle: this.txFromJSON<MarketStatus>,
        shares: this.txFromJSON<i128>,
        deposit: this.txFromJSON<i128>,
        upgrade: this.txFromJSON<null>,
        reserved: this.txFromJSON<i128>,
        withdraw: this.txFromJSON<i128>,
        pool_value: this.txFromJSON<i128>,
        seed_route: this.txFromJSON<null>,
        set_params: this.txFromJSON<null>,
        market_count: this.txFromJSON<u64>,
        total_shares: this.txFromJSON<i128>
  }
}