import { describe, expect, it } from "vitest";
import { WAITS, again, topUp, type TopUpAnswer } from "./topup";

function rig(...answers: TopUpAnswer[]) {
  const said: string[] = [];
  let slept = 0;
  let asked = 0;
  return {
    said,
    get slept() { return slept; },
    get asked() { return asked; },
    deps: {
      ask: async () => answers[Math.min(asked++, answers.length - 1)]!,
      sleep: async (ms: number) => void (slept += ms),
      say: (t: string) => void said.push(t),
      now: () => Date.UTC(2026, 11, 27, 11, 40) / 1000,
    },
  };
}

describe("asking for test money", () => {
  it("is done on the first yes, without waiting", async () => {
    const r = rig({ status: 200, hash: "ab" });
    expect(await topUp(r.deps)).toEqual({ ok: true, hash: "ab" });
    expect(r.slept).toBe(0);
  });

  it("tries again by itself after a testnet failure, counting down", async () => {
    const r = rig({ status: 502 }, { status: 0 }, { status: 200, hash: "cd" });
    expect(await topUp(r.deps)).toEqual({ ok: true, hash: "cd" });
    expect(r.asked).toBe(3);
    expect(r.slept).toBe((WAITS[0] + WAITS[1]) * 1000);
    expect(r.said[0]).toBe("Testnet is busy. Trying again in 3 s…");
    expect(r.said[2]).toBe("Testnet is busy. Trying again in 1 s…");
  });

  it("gives up after four tries and says what to do", async () => {
    const r = rig({ status: 502 });
    expect(await topUp(r.deps)).toMatchObject({ ok: false, note: expect.stringMatching(/after 4 tries.*press Try again/) });
    expect(r.asked).toBe(4);
  });

  it("does not hammer a limit: it says when it lifts", async () => {
    const r = rig({ status: 429, retryAfter: 1800 });
    expect(await topUp(r.deps)).toMatchObject({ ok: false, note: expect.stringContaining("Try again after 12:11.") });
    expect(r.asked).toBe(1);
  });

  it("takes an account that already holds money as done", async () => {
    expect(await topUp(rig({ status: 429 }).deps)).toEqual({ ok: true });
  });

  it("runs a failing setup step again, then passes the error on", async () => {
    const r = rig();
    let n = 0;
    expect(await again(async () => { if (++n < 3) throw new Error("busy"); return n; }, r.deps, "Opening…")).toBe(3);
    await expect(again(async () => { throw new Error("no"); }, r.deps, "Opening…")).rejects.toThrow("no");
  });
});
