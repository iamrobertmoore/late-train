import { Client } from "hello-client";
import { HELLO_CONTRACT_ID, TESTNET } from "./config";

/** Read-only call: simulates `hello(to)` on testnet, no signature or fee needed. */
export async function greet(to: string): Promise<string> {
  const client = new Client({ contractId: HELLO_CONTRACT_ID, ...TESTNET });
  const tx = await client.hello({ to });
  return tx.result.join(" ");
}
