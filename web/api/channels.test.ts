import { describe, expect, it } from "vitest";
import { Channels, channelKey } from "./_lib/channels";

describe("drip channels", () => {
  it("gives each channel its own key, the same one every time", () => {
    const keys = [0, 1, 2].map((i) => channelKey("SECRET", i).publicKey());
    expect(new Set(keys).size).toBe(3);
    expect(channelKey("SECRET", 1).publicKey()).toBe(keys[1]);
    expect(channelKey("OTHER", 1).publicKey()).not.toBe(keys[1]);
  });

  it("never lends one channel to two people at once, and takes it back when a send fails", async () => {
    const c = new Channels(3, () => 0);
    const used: number[] = [];
    let finish = () => {};
    const gate = new Promise<void>((done) => (finish = done));
    const busy = [0, 1, 2].map(() => c.with(async (n) => (used.push(n), gate)));
    expect([...used].sort()).toEqual([0, 1, 2]);
    // All out: a fourth person shares one rather than being turned away.
    expect(await c.with(async (n) => n)).toBe(0);
    finish();
    await Promise.all(busy);
    await expect(c.with(async () => Promise.reject(new Error("refused")))).rejects.toThrow("refused");
    expect(await c.with(async (n) => n)).toBe(0);
  });
});
