/**
 * Prices, or pays for, more storage time for a contract's instance and code. Anyone can pay.
 * Prints the price by simulation; sends only with --send, and never above --max XLM. A plain
 * transaction cannot carry a fee over about 429 XLM, so buy a long extension in steps.
 * Usage: PAYER_SECRET=S... node web/scripts/extend.ts <contractId> <days from now> [--send] [--max 400]
 */
import { Address, Keypair, Operation, SorobanDataBuilder, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";

const [id, days] = process.argv.slice(2);
const send = process.argv.includes("--send");
const max = Number(process.argv[process.argv.indexOf("--max") + 1]) || 400;
const secret = process.env.PAYER_SECRET;
if (!id || !Number(days) || !secret) throw new Error("usage: PAYER_SECRET=S... node web/scripts/extend.ts <contractId> <days> [--send] [--max XLM]");

const server = new rpc.Server("https://soroban-testnet.stellar.org");
const payer = Keypair.fromSecret(secret);
const instance = xdr.LedgerKey.contractData(
  new xdr.LedgerKeyContractData({ contract: new Address(id).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent() }),
);
const entry = (await server.getLedgerEntries(instance)).entries[0];
if (!entry) throw new Error("no live contract with that id");
const code = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: entry.val.contractData().val().instance().executable().wasmHash() }));

const tx = new TransactionBuilder(await server.getAccount(payer.publicKey()), { fee: "100", networkPassphrase: "Test SDF Network ; September 2015" })
  .addOperation(Operation.extendFootprintTtl({ extendTo: Math.round(Number(days) * 17_280) }))
  .setSorobanData(new SorobanDataBuilder().setReadOnly([instance, code]).build())
  .setTimeout(60)
  .build();
const sim = await server.simulateTransaction(tx);
if (!rpc.Api.isSimulationSuccess(sim)) throw new Error("error" in sim ? sim.error : "simulation failed");
const xlm = Number(sim.minResourceFee) / 1e7;
console.log(`${id}: ${days} days from now costs ${xlm.toFixed(1)} XLM`);
if (send) {
  if (xlm > max) throw new Error(`over the ${max} XLM limit; not sent`);
  const ready = rpc.assembleTransaction(tx, sim).build();
  ready.sign(payer);
  const sent = await server.sendTransaction(ready);
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  console.log(done.status, sent.hash);
}
