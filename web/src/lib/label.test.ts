import { describe, expect, it } from "vitest";
import { isCheck, parseTrain } from "./label";

describe("parseTrain", () => {
  it("knows the check market is not a train", () => {
    expect(isCheck("Check market, not a real train", "check:LIV-MAN")).toBe(true);
    expect(parseTrain("Check market, not a real train", "check:LIV-MAN").check).toBe(true);
    expect(isCheck("15:57 VIC-BTN 1W80 GX", "gb-rail:VIC-BTN")).toBe(false);
  });

  it("reads the market opener's labels as listed on testnet", () => {
    expect(parseTrain("16:06 Preston from Barrow-in-Furness", "BIF-PRE", "gb-rail:arr:202612218944818:PRE")).toMatchObject({
      due: "16:06",
      to: "Preston",
      from: "Barrow-in-Furness",
      fromCrs: "BIF",
      toCrs: "PRE",
      date: "2026-12-21",
      check: false,
      replay: false,
    });
    expect(parseTrain("16:15 Leicester from London St Pancras (Intl)", "STP-LEI")).toMatchObject({
      to: "Leicester",
      from: "London St Pancras (Intl)",
    });
  });

  it("reads the compact label", () => {
    const t = parseTrain("15:57 VIC-BTN 1W80 GX", "gb-rail:VIC-BTN", "gb-rail:arr:202612218840589:BTN");
    expect(t).toMatchObject({
      due: "15:57",
      fromCrs: "VIC",
      toCrs: "BTN",
      from: "London Victoria",
      to: "Brighton",
      headcode: "1W80",
      operator: "GX",
      date: "2026-12-21",
    });
  });

  it("reads a label with no time (the recorder's own form)", () => {
    const t = parseTrain("1W80 GX VIC-BTN", "VIC-BTN");
    expect(t.due).toBeUndefined();
    expect(t.to).toBe("Brighton");
    expect(t.headcode).toBe("1W80");
  });

  it("reads station names written out", () => {
    const t = parseTrain("14:04 Liverpool Lime Street to Manchester Piccadilly", "");
    expect(t).toMatchObject({ due: "14:04", from: "Liverpool Lime Street", to: "Manchester Piccadilly" });
  });

  it("falls back to the route for stations, and shows unknown codes as codes", () => {
    const t = parseTrain("Evening service", "gb-rail:XYZ-LDS");
    expect(t.from).toBe("XYZ");
    expect(t.to).toBe("Leeds");
  });

  it("takes the destination from the oracle subject when nothing else names it", () => {
    const t = parseTrain("Some train", "", "gb-rail:arr:202612217427469:KGX");
    expect(t.to).toBe("London King's Cross");
    expect(t.date).toBe("2026-12-21");
  });
});

describe("replays", () => {
  it("are marked and keep their recorded date", () => {
    const t = parseTrain("Replay: 15:57 VIC-BTN 1W80 GX", "replay:VIC-BTN", "replay:gb-rail:arr:202612188840589:BTN");
    expect(t.replay).toBe(true);
    expect(t).toMatchObject({ due: "15:57", to: "Brighton", date: "2026-12-18" });
    expect(parseTrain("15:57 VIC-BTN", "gb-rail:VIC-BTN").replay).toBe(false);
  });
});
