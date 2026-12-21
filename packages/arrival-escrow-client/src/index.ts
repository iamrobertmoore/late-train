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
    contractId: "CBZ3B2Z5XINTNRHCEZZF7KLV3PYPUXVQKTIVLFTIV6KFYJPD77UMPDXC",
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
  released: boolean;
  sender: string;
  token: string;
}

export const Errors = {
  1: {message:"BadAmount"},
  2: {message:"Unknown"},
  3: {message:"NotFinal"},
  4: {message:"Released"}
}

export interface Client {
  /**
   * Construct and simulate a deal transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  deal: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Deal>>

  /**
   * Construct and simulate a lock transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Locks `amount` from `sender` until `event` is decided. Returns the deal id.
   */
  lock: ({sender, recipient, token, amount, oracle, event, max_delay}: {sender: string, recipient: string, token: string, amount: i128, oracle: string, event: Buffer, max_delay: i128}, options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a release transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pays the recipient or refunds the sender, from the oracle's final outcome.
   * Returns the address that was paid.
   */
  release: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<string>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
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
    return ContractClient.deploy(null, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAQAAAAAAAAAAAAAABERlYWwAAAAIAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAABWV2ZW50AAAAAAAD7gAAACAAAAA8UGF5IHRoZSByZWNpcGllbnQgaWYgdGhlIGRlbGF5IGlzIGF0IG1vc3QgdGhpcyBtYW55IHNlY29uZHMuAAAACW1heF9kZWxheQAAAAAAAAsAAAAAAAAABm9yYWNsZQAAAAAAEwAAAAAAAAAJcmVjaXBpZW50AAAAAAAAEwAAAAAAAAAIcmVsZWFzZWQAAAABAAAAAAAAAAZzZW5kZXIAAAAAABMAAAAAAAAABXRva2VuAAAAAAAAEw==",
        "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAABAAAAAAAAAAJQmFkQW1vdW50AAAAAAAAAQAAAAAAAAAHVW5rbm93bgAAAAACAAAAAAAAAAhOb3RGaW5hbAAAAAMAAAAAAAAACFJlbGVhc2VkAAAABA==",
        "AAAAAAAAAAAAAAAEZGVhbAAAAAEAAAAAAAAAAmlkAAAAAAAGAAAAAQAAB9AAAAAERGVhbA==",
        "AAAAAAAAAEtMb2NrcyBgYW1vdW50YCBmcm9tIGBzZW5kZXJgIHVudGlsIGBldmVudGAgaXMgZGVjaWRlZC4gUmV0dXJucyB0aGUgZGVhbCBpZC4AAAAABGxvY2sAAAAHAAAAAAAAAAZzZW5kZXIAAAAAABMAAAAAAAAACXJlY2lwaWVudAAAAAAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAZvcmFjbGUAAAAAABMAAAAAAAAABWV2ZW50AAAAAAAD7gAAACAAAAAAAAAACW1heF9kZWxheQAAAAAAAAsAAAABAAAABg==",
        "AAAAAAAAAG1QYXlzIHRoZSByZWNpcGllbnQgb3IgcmVmdW5kcyB0aGUgc2VuZGVyLCBmcm9tIHRoZSBvcmFjbGUncyBmaW5hbCBvdXRjb21lLgpSZXR1cm5zIHRoZSBhZGRyZXNzIHRoYXQgd2FzIHBhaWQuAAAAAAAAB3JlbGVhc2UAAAAAAQAAAAAAAAACaWQAAAAAAAYAAAABAAAAEw==" ]),
      options
    )
  }
  public readonly fromJSON = {
    deal: this.txFromJSON<Deal>,
        lock: this.txFromJSON<u64>,
        release: this.txFromJSON<string>
  }
}