import { afterEach, describe, expect, it } from "vitest";
import { POST } from "./drip";

const req = (body: string) => new Request("http://localhost/api/drip", { method: "POST", body, headers: { "content-type": "application/json" } });

describe("drip", () => {
  const before = process.env.DRIP_SECRET;
  afterEach(() => {
    if (before === undefined) delete process.env.DRIP_SECRET;
    else process.env.DRIP_SECRET = before;
  });

  it("says so when it is not configured", async () => {
    delete process.env.DRIP_SECRET;
    const r = await POST(req(JSON.stringify({ address: "GCYE2OTWALDRYVC64NNHUK5GVTHFOF6D7CTU67XQV2F463GMBGBGZLDL" })));
    expect(r.status).toBe(503);
  });

  it("refuses what is not an account address, before touching the network", async () => {
    process.env.DRIP_SECRET = "SDUMMY";
    expect((await POST(req("not json"))).status).toBe(400);
    expect((await POST(req(JSON.stringify({ address: "GNOPE" })))).status).toBe(400);
    expect((await POST(req(JSON.stringify({})))).status).toBe(400);
  });
});
