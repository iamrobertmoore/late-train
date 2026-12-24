/** Runs made-up reads through the live oracle by simulation: its real code and settings, nothing sent or kept. */
import { Account, Address, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { CONTRACTS, REPORTERS, TESTNET } from "../config";
import type { Answer, Attack, Claim } from "../lib/rehearse";

const server = new rpc.Server(TESTNET.rpcUrl);

export interface Rehearsal {
  answers: Answer[];
  /** Seconds late, when the oracle would now give an answer. */
  outcome?: number;
  ledger: number;
}

function claimVal(c: Claim, stranger: string): xdr.ScVal {
  const reporter = c.who === "a" ? REPORTERS[0]! : c.who === "b" ? REPORTERS[1]! : stranger;
  return nativeToScVal(
    { reporter: new Address(reporter), value: BigInt(c.value), age: BigInt(c.age) },
    { type: { reporter: ["symbol", "address"], value: ["symbol", "i128"], age: ["symbol", "i64"] } },
  );
}

export async function rehearse(attack: Attack): Promise<Rehearsal> {
  const stranger = Keypair.random().publicKey();
  const tx = new TransactionBuilder(new Account(stranger, "0"), { fee: "100", networkPassphrase: TESTNET.networkPassphrase })
    .addOperation(
      new Contract(CONTRACTS.rehearsal).call(
        "run",
        new Address(CONTRACTS.oracle).toScVal(),
        nativeToScVal(`rehearsal:${stranger}`),
        nativeToScVal(BigInt(attack.startsIn), { type: "i64" }),
        xdr.ScVal.scvVec(attack.claims.map((c) => claimVal(c, stranger))),
      ),
    )
    .setTimeout(30)
    .build();
  // "Allow non-root" because the signatures are needed inside a call made by the rehearsal contract. In a
  // simulation they are noted, not checked: the visitor plays an attacker who already has the keys.
  const sim = await server.simulateTransaction(tx, undefined, "record_allow_nonroot");
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error("error" in sim ? sim.error : "no result");
  const r = scValToNative(sim.result.retval) as { answers: [Answer][]; outcome: bigint | null };
  return { answers: r.answers.map((a) => a[0]), outcome: r.outcome === null || r.outcome === undefined ? undefined : Number(r.outcome), ledger: sim.latestLedger };
}
