import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ALICE_SECRET, cfg, fakeChain, type Fake } from "./fake.test-helpers.js";
import { buildServer, TOOL_NAMES } from "./server.js";

async function connect(chain: Fake, secret?: string) {
  const server = buildServer(chain, cfg, secret);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  return client;
}

function text(r: Awaited<ReturnType<Client["callTool"]>>) {
  return (r.content as { text: string }[])[0].text;
}

describe("MCP server", () => {
  it("lists the six tools, with read tools marked read only", async () => {
    const client = await connect(fakeChain());
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools) expect(t.annotations?.readOnlyHint).toBe(t.name !== "back");
  });

  it("answers a read tool with JSON", async () => {
    const client = await connect(fakeChain());
    const r = await client.callTool({ name: "pool", arguments: {} });
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(text(r)).value_usdc).toBe("9.0952381");
  });

  it("returns errors as tool errors, not crashes", async () => {
    const client = await connect(fakeChain());
    const r = await client.callTool({ name: "market", arguments: { id: 99 } });
    expect(r.isError).toBe(true);
  });

  it("refuses back without a secret", async () => {
    const chain = fakeChain();
    const client = await connect(chain);
    const r = await client.callTool({ name: "back", arguments: { market: 0, side: "late", stake_usdc: "0.5" } });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/LATE_TRAIN_SECRET/);
    expect(chain.calls).toEqual([]);
  });

  it("never echoes the secret, even when the chain's error contains it", async () => {
    const chain = fakeChain();
    chain.back = async () => {
      throw new Error(`signing failed for ${ALICE_SECRET}`);
    };
    const client = await connect(chain, ALICE_SECRET);
    const r = await client.callTool({ name: "back", arguments: { market: 0, side: "late", stake_usdc: "0.5" } });
    expect(r.isError).toBe(true);
    expect(text(r)).not.toContain(ALICE_SECRET);
    expect(text(r)).toContain("[secret]");
  });

  it("backs a side through the protocol", async () => {
    const chain = fakeChain();
    const client = await connect(chain, ALICE_SECRET);
    const r = await client.callTool({ name: "back", arguments: { market: 0, side: "late", stake_usdc: 1 } });
    expect(JSON.parse(text(r))).toMatchObject({ tx: "f00d", stake_usdc: "1", pays_if_right_usdc: "3.1746031" });
  });
});
