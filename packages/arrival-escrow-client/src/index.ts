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
    contractId: "CD2Z3UEKAYAHDBH2RQNTXWQOQRDSPB4NN52LU6ZMB76P5PYJ5DQPZWNJ",
  }
} as const


export interface Deal {
  amount: i128;
  event: Buffer;
  /**
 * Pay the recipient if the delay is at most this many seconds.
 */
max_delay: i128;
  oracle: string;
  recipient: string;
  /**
 * From this time a deal that still cannot pay the recipient refunds the sender.
 */
refund_at: u64;
  released: boolean;
  sender: string;
  token: string;
}

export const Errors = {
  1: {message:"BadAmount"},
  2: {message:"Unknown"},
  /**
   * No final outcome yet and `refund_at` has not come, or the oracle could not be asked.
   */
  3: {message:"NotFinal"},
  4: {message:"Released"},
  /**
   * `refund_at` must be in the future and at most `MAX_WAIT` away.
   */
  5: {message:"BadDeadline"},
  /**
   * The recipient cannot receive the token yet. After `refund_at` the sender gets it back.
   */
  6: {message:"Unpayable"},
  /**
   * The escrow itself cannot be the recipient: nothing could move the money again.
   */
  7: {message:"BadRecipient"}
}

export interface Client {
  /**
   * Construct and simulate a deal transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  deal: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Deal>>

  /**
   * Construct and simulate a lock transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Locks `amount` from `sender` until `event` is decided or `refund_at` passes.
   * Returns the deal id.
   */
  lock: ({sender, recipient, token, amount, oracle, event, max_delay, refund_at}: {sender: string, recipient: string, token: string, amount: i128, oracle: string, event: Buffer, max_delay: i128, refund_at: u64}, options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a release transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pays the recipient or refunds the sender. Anyone can call. Returns the address paid.
   */
  release: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<string>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {first_id}: {first_id: u64},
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
    return ContractClient.deploy({first_id}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAQAAAAAAAAAAAAAABERlYWwAAAAJAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAABWV2ZW50AAAAAAAD7gAAACAAAAA8UGF5IHRoZSByZWNpcGllbnQgaWYgdGhlIGRlbGF5IGlzIGF0IG1vc3QgdGhpcyBtYW55IHNlY29uZHMuAAAACW1heF9kZWxheQAAAAAAAAsAAAAAAAAABm9yYWNsZQAAAAAAEwAAAAAAAAAJcmVjaXBpZW50AAAAAAAAEwAAAE1Gcm9tIHRoaXMgdGltZSBhIGRlYWwgdGhhdCBzdGlsbCBjYW5ub3QgcGF5IHRoZSByZWNpcGllbnQgcmVmdW5kcyB0aGUgc2VuZGVyLgAAAAAAAAlyZWZ1bmRfYXQAAAAAAAAGAAAAAAAAAAhyZWxlYXNlZAAAAAEAAAAAAAAABnNlbmRlcgAAAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAAT",
        "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAABwAAAAAAAAAJQmFkQW1vdW50AAAAAAAAAQAAAAAAAAAHVW5rbm93bgAAAAACAAAAVE5vIGZpbmFsIG91dGNvbWUgeWV0IGFuZCBgcmVmdW5kX2F0YCBoYXMgbm90IGNvbWUsIG9yIHRoZSBvcmFjbGUgY291bGQgbm90IGJlIGFza2VkLgAAAAhOb3RGaW5hbAAAAAMAAAAAAAAACFJlbGVhc2VkAAAABAAAAD5gcmVmdW5kX2F0YCBtdXN0IGJlIGluIHRoZSBmdXR1cmUgYW5kIGF0IG1vc3QgYE1BWF9XQUlUYCBhd2F5LgAAAAAAC0JhZERlYWRsaW5lAAAAAAUAAABWVGhlIHJlY2lwaWVudCBjYW5ub3QgcmVjZWl2ZSB0aGUgdG9rZW4geWV0LiBBZnRlciBgcmVmdW5kX2F0YCB0aGUgc2VuZGVyIGdldHMgaXQgYmFjay4AAAAAAAlVbnBheWFibGUAAAAAAAAGAAAATlRoZSBlc2Nyb3cgaXRzZWxmIGNhbm5vdCBiZSB0aGUgcmVjaXBpZW50OiBub3RoaW5nIGNvdWxkIG1vdmUgdGhlIG1vbmV5IGFnYWluLgAAAAAADEJhZFJlY2lwaWVudAAAAAc=",
        "AAAAAAAAAAAAAAAEZGVhbAAAAAEAAAAAAAAAAmlkAAAAAAAGAAAAAQAAB9AAAAAERGVhbA==",
        "AAAAAAAAAGFMb2NrcyBgYW1vdW50YCBmcm9tIGBzZW5kZXJgIHVudGlsIGBldmVudGAgaXMgZGVjaWRlZCBvciBgcmVmdW5kX2F0YCBwYXNzZXMuClJldHVybnMgdGhlIGRlYWwgaWQuAAAAAAAABGxvY2sAAAAIAAAAAAAAAAZzZW5kZXIAAAAAABMAAAAAAAAACXJlY2lwaWVudAAAAAAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAZvcmFjbGUAAAAAABMAAAAAAAAABWV2ZW50AAAAAAAD7gAAACAAAAAAAAAACW1heF9kZWxheQAAAAAAAAsAAAAAAAAACXJlZnVuZF9hdAAAAAAAAAYAAAABAAAABg==",
        "AAAAAAAAAFRQYXlzIHRoZSByZWNpcGllbnQgb3IgcmVmdW5kcyB0aGUgc2VuZGVyLiBBbnlvbmUgY2FuIGNhbGwuIFJldHVybnMgdGhlIGFkZHJlc3MgcGFpZC4AAAAHcmVsZWFzZQAAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAAT",
        "AAAAAAAAAHNgZmlyc3RfaWRgIGlzIHRoZSBpZCBvZiB0aGUgZmlyc3QgZGVhbCwgc28gdGhhdCBhIG5ldyBkZXBsb3ltZW50IGNhbiBjYXJyeSBvbiBmcm9tIHRoZQpudW1iZXJzIGFuIGVhcmxpZXIgb25lIHVzZWQuAAAAAA1fX2NvbnN0cnVjdG9yAAAAAAAAAQAAAAAAAAAIZmlyc3RfaWQAAAAGAAAAAA==" ]),
      options
    )
  }
  public readonly fromJSON = {
    deal: this.txFromJSON<Deal>,
        lock: this.txFromJSON<u64>,
        release: this.txFromJSON<string>
  }
}