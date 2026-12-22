import { describe, expect, it } from "vitest";
import { PRODUCTION_HOST, passkeyHost } from "./host";

const at = (url: string) => {
  const u = new URL(url);
  return passkeyHost({ hostname: u.hostname, origin: u.origin, protocol: u.protocol });
};

describe("passkey RP ID", () => {
  it("is localhost in development, whatever the port", () => {
    expect(at("http://localhost:5175/#/pool")).toEqual({ rpId: "localhost", allowedOrigins: ["http://localhost:5175"] });
  });

  it("is the production host on the production site", () => {
    expect(PRODUCTION_HOST).toBe("late-train-uk.vercel.app");
    expect(at("https://late-train-uk.vercel.app/")).toEqual({ rpId: "late-train-uk.vercel.app", allowedOrigins: ["https://late-train-uk.vercel.app"] });
  });

  it("offers no passkeys on preview deployments, other hosts or plain http", () => {
    expect(at("https://late-train-git-lane-passkey-robert.vercel.app/")).toBeUndefined();
    expect(at("https://late-train-abc123.vercel.app/")).toBeUndefined();
    expect(at("http://late-train-uk.vercel.app/")).toBeUndefined();
    expect(at("http://127.0.0.1:5175/")).toBeUndefined();
    expect(at("https://example.com/")).toBeUndefined();
  });
});
