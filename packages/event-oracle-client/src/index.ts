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
    contractId: "CC72VZUDWJ4PSHMB6JQK4GPFKFJNFFM6YJ32QQXQJMK44GK5OU3ZWNRV",
  }
} as const


export interface Read {
  observed_at: u64;
  value: i128;
}

export const Errors = {
  1: {message:"BadConfig"},
  2: {message:"NotReporter"},
  3: {message:"UnknownEvent"},
  4: {message:"EventExists"},
  5: {message:"NotOpen"},
  6: {message:"NotDisputable"},
  7: {message:"NotDisputed"}
}


export interface Event {
  decided_at: u64;
  /**
 * Seconds a decided outcome stays disputable. Zero means final at once.
 */
dispute_window: u64;
  /**
 * No read observed before this time is accepted.
 */
not_before: u64;
  reads: Map<string, Read>;
  refusals: u32;
  status: Status;
  subject: string;
  value: i128;
}


export interface Config {
  /**
 * Oldest a read may be, in seconds, when it reaches the contract.
 */
max_age: u64;
  /**
 * Largest gap between reads that still counts as agreement, in value units.
 */
tolerance: i128;
}

export type Status = {tag: "Open", values: void} | {tag: "Proposed", values: void} | {tag: "Final", values: void} | {tag: "Disputed", values: void};






/**
 * What happened to one call to `report`.
 */
export type ReportResult = {tag: "Waiting", values: void} | {tag: "Decided", values: void} | {tag: "RefusedStale", values: void} | {tag: "RefusedFuture", values: void} | {tag: "RefusedEarly", values: void} | {tag: "RefusedDisagree", values: void};


/**
 * A final outcome. `value` is in the unit the oracle documents (for trains: seconds of
 * arrival delay, negative when early). `timestamp` is the ledger time it became final.
 */
export interface EventData {
  timestamp: u64;
  value: i128;
}

export interface Client {
  /**
   * Construct and simulate a open transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Opens an event. Returns its id, the SHA-256 of `subject`. Admin only.
   */
  open: ({subject, not_before, dispute_window}: {subject: string, not_before: u64, dispute_window: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Buffer>>

  /**
   * Construct and simulate a event transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  event: ({event}: {event: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Event>>

  /**
   * Construct and simulate a id_of transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  id_of: ({subject}: {subject: string}, options?: MethodOptions) => Promise<AssembledTransaction<Buffer>>

  /**
   * Construct and simulate a config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  config: (options?: MethodOptions) => Promise<AssembledTransaction<Config>>

  /**
   * Construct and simulate a report transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * A reporter's read of `event`: `value` as seen in its source at `observed_at`.
   */
  report: ({reporter, event, value, observed_at}: {reporter: string, event: Buffer, value: i128, observed_at: u64}, options?: MethodOptions) => Promise<AssembledTransaction<ReportResult>>

  /**
   * Construct and simulate a status transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  status: ({event}: {event: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Status>>

  /**
   * Construct and simulate a dispute transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Freezes a proposed outcome inside its dispute window. Admin or a reporter.
   */
  dispute: ({by, event}: {by: string, event: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a outcome transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  outcome: ({event}: {event: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Option<EventData>>>

  /**
   * Construct and simulate a decimals transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  decimals: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a reporters transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  reporters: (options?: MethodOptions) => Promise<AssembledTransaction<Array<string>>>

  /**
   * Construct and simulate a void_value transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The value consumers should treat as "did not happen".
   */
  void_value: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a set_reporters transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Replaces the reporter set, for key rotation. Admin only.
   */
  set_reporters: ({reporters}: {reporters: Array<string>}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a settle_dispute transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Settles a disputed event with the admin's value. Admin only.
   */
  settle_dispute: ({event, value}: {event: Buffer, value: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {admin, reporters, config}: {admin: string, reporters: Array<string>, config: Config},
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
    return ContractClient.deploy({admin, reporters, config}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAQAAAAAAAAAAAAAABFJlYWQAAAACAAAAAAAAAAtvYnNlcnZlZF9hdAAAAAAGAAAAAAAAAAV2YWx1ZQAAAAAAAAs=",
        "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAABwAAAAAAAAAJQmFkQ29uZmlnAAAAAAAAAQAAAAAAAAALTm90UmVwb3J0ZXIAAAAAAgAAAAAAAAAMVW5rbm93bkV2ZW50AAAAAwAAAAAAAAALRXZlbnRFeGlzdHMAAAAABAAAAAAAAAAHTm90T3BlbgAAAAAFAAAAAAAAAA1Ob3REaXNwdXRhYmxlAAAAAAAABgAAAAAAAAALTm90RGlzcHV0ZWQAAAAABw==",
        "AAAAAQAAAAAAAAAAAAAABUV2ZW50AAAAAAAACAAAAAAAAAAKZGVjaWRlZF9hdAAAAAAABgAAAEVTZWNvbmRzIGEgZGVjaWRlZCBvdXRjb21lIHN0YXlzIGRpc3B1dGFibGUuIFplcm8gbWVhbnMgZmluYWwgYXQgb25jZS4AAAAAAAAOZGlzcHV0ZV93aW5kb3cAAAAAAAYAAAAuTm8gcmVhZCBvYnNlcnZlZCBiZWZvcmUgdGhpcyB0aW1lIGlzIGFjY2VwdGVkLgAAAAAACm5vdF9iZWZvcmUAAAAAAAYAAAAAAAAABXJlYWRzAAAAAAAD7AAAABMAAAfQAAAABFJlYWQAAAAAAAAACHJlZnVzYWxzAAAABAAAAAAAAAAGc3RhdHVzAAAAAAfQAAAABlN0YXR1cwAAAAAAAAAAAAdzdWJqZWN0AAAAABAAAAAAAAAABXZhbHVlAAAAAAAACw==",
        "AAAAAQAAAAAAAAAAAAAABkNvbmZpZwAAAAAAAgAAAD9PbGRlc3QgYSByZWFkIG1heSBiZSwgaW4gc2Vjb25kcywgd2hlbiBpdCByZWFjaGVzIHRoZSBjb250cmFjdC4AAAAAB21heF9hZ2UAAAAABgAAAElMYXJnZXN0IGdhcCBiZXR3ZWVuIHJlYWRzIHRoYXQgc3RpbGwgY291bnRzIGFzIGFncmVlbWVudCwgaW4gdmFsdWUgdW5pdHMuAAAAAAAACXRvbGVyYW5jZQAAAAAAAAs=",
        "AAAAAgAAAAAAAAAAAAAABlN0YXR1cwAAAAAABAAAAAAAAAAiV2FpdGluZyBmb3IgYWdyZWVpbmcsIGZyZXNoIHJlYWRzLgAAAAAABE9wZW4AAAAAAAAANVJlcG9ydGVycyBhZ3JlZWQ7IGZpbmFsIHdoZW4gdGhlIGRpc3B1dGUgd2luZG93IGVuZHMuAAAAAAAACFByb3Bvc2VkAAAAAAAAABxGaW5hbC4gYG91dGNvbWVgIHJldHVybnMgaXQuAAAABUZpbmFsAAAAAAAAAAAAAC9Gcm96ZW4gYnkgYSBkaXNwdXRlIHVudGlsIHRoZSBhZG1pbiBzZXR0bGVzIGl0LgAAAAAIRGlzcHV0ZWQ=",
        "AAAABQAAAAAAAAAAAAAABk9wZW5lZAAAAAAAAQAAAAZvcGVuZWQAAAAAAAIAAAAAAAAABWV2ZW50AAAAAAAD7gAAACAAAAABAAAAAAAAAAdzdWJqZWN0AAAAABAAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAB0RlY2lkZWQAAAAAAQAAAAdkZWNpZGVkAAAAAAMAAAAAAAAABWV2ZW50AAAAAAAD7gAAACAAAAABAAAAAAAAAAV2YWx1ZQAAAAAAAAsAAAAAAAAAAAAAAAhmaW5hbF9hdAAAAAYAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAB1JlZnVzZWQAAAAAAQAAAAdyZWZ1c2VkAAAAAAMAAAAAAAAABWV2ZW50AAAAAAAD7gAAACAAAAABAAAAAAAAAAhyZXBvcnRlcgAAABMAAAAAAAAAAAAAAAZyZXN1bHQAAAAAB9AAAAAMUmVwb3J0UmVzdWx0AAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAACERpc3B1dGVkAAAAAQAAAAhkaXNwdXRlZAAAAAIAAAAAAAAABWV2ZW50AAAAAAAD7gAAACAAAAABAAAAAAAAAAJieQAAAAAAEwAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAACFJlcG9ydGVkAAAAAQAAAAhyZXBvcnRlZAAAAAQAAAAAAAAABWV2ZW50AAAAAAAD7gAAACAAAAABAAAAAAAAAAhyZXBvcnRlcgAAABMAAAAAAAAAAAAAAAV2YWx1ZQAAAAAAAAsAAAAAAAAAAAAAAAtvYnNlcnZlZF9hdAAAAAAGAAAAAAAAAAI=",
        "AAAAAgAAACZXaGF0IGhhcHBlbmVkIHRvIG9uZSBjYWxsIHRvIGByZXBvcnRgLgAAAAAAAAAAAAxSZXBvcnRSZXN1bHQAAAAGAAAAAAAAAChTdG9yZWQ7IHdhaXRpbmcgZm9yIHRoZSBvdGhlciByZXBvcnRlcnMuAAAAB1dhaXRpbmcAAAAAAAAAADNBbGwgcmVhZHMgYWdyZWVkOiB0aGUgb3V0Y29tZSBpcyBwcm9wb3NlZCBvciBmaW5hbC4AAAAAB0RlY2lkZWQAAAAAAAAAACtSZWZ1c2VkOiB0aGUgcmVhZCB3YXMgb2xkZXIgdGhhbiBgbWF4X2FnZWAuAAAAAAxSZWZ1c2VkU3RhbGUAAAAAAAAALlJlZnVzZWQ6IHRoZSByZWFkIGNsYWltcyBhIHRpbWUgaW4gdGhlIGZ1dHVyZS4AAAAAAA1SZWZ1c2VkRnV0dXJlAAAAAAAAAAAAAD9SZWZ1c2VkOiB0aGUgcmVhZCBpcyBmcm9tIGJlZm9yZSB0aGUgZXZlbnQgY291bGQgaGF2ZSBoYXBwZW5lZC4AAAAADFJlZnVzZWRFYXJseQAAAAAAAAA1UmVmdXNlZDogdGhlIHJlYWRzIGRpc2FncmVlZC4gQWxsIHJlYWRzIHdlcmUgY2xlYXJlZC4AAAAAAAAPUmVmdXNlZERpc2FncmVlAA==",
        "AAAAAAAAAEVPcGVucyBhbiBldmVudC4gUmV0dXJucyBpdHMgaWQsIHRoZSBTSEEtMjU2IG9mIGBzdWJqZWN0YC4gQWRtaW4gb25seS4AAAAAAAAEb3BlbgAAAAMAAAAAAAAAB3N1YmplY3QAAAAAEAAAAAAAAAAKbm90X2JlZm9yZQAAAAAABgAAAAAAAAAOZGlzcHV0ZV93aW5kb3cAAAAAAAYAAAABAAAD7gAAACA=",
        "AAAAAAAAAAAAAAAFZXZlbnQAAAAAAAABAAAAAAAAAAVldmVudAAAAAAAA+4AAAAgAAAAAQAAB9AAAAAFRXZlbnQAAAA=",
        "AAAAAAAAAAAAAAAFaWRfb2YAAAAAAAABAAAAAAAAAAdzdWJqZWN0AAAAABAAAAABAAAD7gAAACA=",
        "AAAAAAAAAAAAAAAGY29uZmlnAAAAAAAAAAAAAQAAB9AAAAAGQ29uZmlnAAA=",
        "AAAAAAAAAE1BIHJlcG9ydGVyJ3MgcmVhZCBvZiBgZXZlbnRgOiBgdmFsdWVgIGFzIHNlZW4gaW4gaXRzIHNvdXJjZSBhdCBgb2JzZXJ2ZWRfYXRgLgAAAAAAAAZyZXBvcnQAAAAAAAQAAAAAAAAACHJlcG9ydGVyAAAAEwAAAAAAAAAFZXZlbnQAAAAAAAPuAAAAIAAAAAAAAAAFdmFsdWUAAAAAAAALAAAAAAAAAAtvYnNlcnZlZF9hdAAAAAAGAAAAAQAAB9AAAAAMUmVwb3J0UmVzdWx0",
        "AAAAAAAAAAAAAAAGc3RhdHVzAAAAAAABAAAAAAAAAAVldmVudAAAAAAAA+4AAAAgAAAAAQAAB9AAAAAGU3RhdHVzAAA=",
        "AAAAAAAAAEpGcmVlemVzIGEgcHJvcG9zZWQgb3V0Y29tZSBpbnNpZGUgaXRzIGRpc3B1dGUgd2luZG93LiBBZG1pbiBvciBhIHJlcG9ydGVyLgAAAAAAB2Rpc3B1dGUAAAAAAgAAAAAAAAACYnkAAAAAABMAAAAAAAAABWV2ZW50AAAAAAAD7gAAACAAAAAA",
        "AAAAAAAAAAAAAAAHb3V0Y29tZQAAAAABAAAAAAAAAAVldmVudAAAAAAAA+4AAAAgAAAAAQAAA+gAAAfQAAAACUV2ZW50RGF0YQAAAA==",
        "AAAAAAAAAAAAAAAIZGVjaW1hbHMAAAAAAAAAAQAAAAQ=",
        "AAAAAAAAAAAAAAAJcmVwb3J0ZXJzAAAAAAAAAAAAAAEAAAPqAAAAEw==",
        "AAAAAAAAADVUaGUgdmFsdWUgY29uc3VtZXJzIHNob3VsZCB0cmVhdCBhcyAiZGlkIG5vdCBoYXBwZW4iLgAAAAAAAAp2b2lkX3ZhbHVlAAAAAAAAAAAAAQAAAAs=",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAMAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAJcmVwb3J0ZXJzAAAAAAAD6gAAABMAAAAAAAAABmNvbmZpZwAAAAAH0AAAAAZDb25maWcAAAAAAAA=",
        "AAAAAAAAADhSZXBsYWNlcyB0aGUgcmVwb3J0ZXIgc2V0LCBmb3Iga2V5IHJvdGF0aW9uLiBBZG1pbiBvbmx5LgAAAA1zZXRfcmVwb3J0ZXJzAAAAAAAAAQAAAAAAAAAJcmVwb3J0ZXJzAAAAAAAD6gAAABMAAAAA",
        "AAAAAAAAADxTZXR0bGVzIGEgZGlzcHV0ZWQgZXZlbnQgd2l0aCB0aGUgYWRtaW4ncyB2YWx1ZS4gQWRtaW4gb25seS4AAAAOc2V0dGxlX2Rpc3B1dGUAAAAAAAIAAAAAAAAABWV2ZW50AAAAAAAD7gAAACAAAAAAAAAABXZhbHVlAAAAAAAACwAAAAA=",
        "AAAAAQAAAKlBIGZpbmFsIG91dGNvbWUuIGB2YWx1ZWAgaXMgaW4gdGhlIHVuaXQgdGhlIG9yYWNsZSBkb2N1bWVudHMgKGZvciB0cmFpbnM6IHNlY29uZHMgb2YKYXJyaXZhbCBkZWxheSwgbmVnYXRpdmUgd2hlbiBlYXJseSkuIGB0aW1lc3RhbXBgIGlzIHRoZSBsZWRnZXIgdGltZSBpdCBiZWNhbWUgZmluYWwuAAAAAAAAAAAAAAlFdmVudERhdGEAAAAAAAACAAAAAAAAAAl0aW1lc3RhbXAAAAAAAAAGAAAAAAAAAAV2YWx1ZQAAAAAAAAs=" ]),
      options
    )
  }
  public readonly fromJSON = {
    open: this.txFromJSON<Buffer>,
        event: this.txFromJSON<Event>,
        id_of: this.txFromJSON<Buffer>,
        config: this.txFromJSON<Config>,
        report: this.txFromJSON<ReportResult>,
        status: this.txFromJSON<Status>,
        dispute: this.txFromJSON<null>,
        outcome: this.txFromJSON<Option<EventData>>,
        decimals: this.txFromJSON<u32>,
        reporters: this.txFromJSON<Array<string>>,
        void_value: this.txFromJSON<i128>,
        set_reporters: this.txFromJSON<null>,
        settle_dispute: this.txFromJSON<null>
  }
}