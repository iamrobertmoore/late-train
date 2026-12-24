import { describe, expect, it } from "vitest";
import { ATTACKS, answerWords, checkNumber, ownAttack, saidWords, headline } from "./rehearse";

const cfg = { maxAge: 180, tolerance: 60 };
const attack = (id: string) => ATTACKS.find((a) => a.id === id)!;

describe("attacks on the oracle", () => {
  it("say who claimed what, and when", () => {
    expect(saidWords({ who: "a", value: 1500, age: 5 })).toContain("read 5 s ago");
    expect(saidWords({ who: "a", value: 1500, age: 600 })).toContain("read 10 min ago");
    expect(saidWords({ who: "a", value: 0, age: 0 })).toContain("read just now");
    expect(saidWords({ who: "a", value: 0, age: -90 })).toContain("read 90 s from now");
  });

  it("only call it fooled when the made-up train ends up late", () => {
    expect(headline(attack("lie"), undefined)).toMatchObject({ title: "Not decided", fooled: false });
    expect(headline(attack("after"), 0).fooled).toBe(false);
    expect(headline(attack("both"), 1500)).toMatchObject({ fooled: true });
    expect(headline(ownAttack(20, 20.5, 5), 1200).fooled).toBe(false);
    // One liar, inside the tolerance: 5:10 late becomes 4:20, which is on time.
    expect(headline(attack("nudge"), 260)).toMatchObject({ title: expect.stringMatching(/^Fooled: 4 min/), fooled: true });
  });

  it("put the oracle's own limits in the refusals", () => {
    expect(answerWords("RefusedStale", cfg)).toEqual({ text: "Refused: more than 3 minutes old", refused: true });
    expect(answerWords("RefusedDisagree", cfg).text).toContain("60 s apart");
    expect(answerWords("Waiting", cfg).refused).toBe(false);
  });

  it("take minutes as seconds and refuse what is not a number in range", () => {
    expect(ownAttack(20.5, -1, 7).claims).toEqual([{ who: "a", value: 1230, age: 7 }, { who: "b", value: -60, age: 7 }]);
    expect(checkNumber(" 20.5 ", -60, 600, false)).toBe(20.5);
    for (const bad of ["", "abc", "1e3", "601", "-61"]) expect(checkNumber(bad, -60, 600, false)).toBeUndefined();
    expect(checkNumber("7.5", 0, 60, true)).toBeUndefined();
  });
});
