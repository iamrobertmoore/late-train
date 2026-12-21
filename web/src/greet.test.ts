import { describe, expect, it } from "vitest";
import { greet } from "./greet";

// Talks to the real testnet contract. Skipped in CI unless LIVE=1.
describe.runIf(process.env.LIVE === "1")("hello contract on testnet", () => {
  it("returns a greeting", async () => {
    expect(await greet("CI")).toBe("Hello CI");
  }, 30_000);
});

describe("config", () => {
  it("has a contract id", async () => {
    const { HELLO_CONTRACT_ID } = await import("./config");
    expect(HELLO_CONTRACT_ID).toMatch(/^C[A-Z2-7]{55}$/);
  });
});
