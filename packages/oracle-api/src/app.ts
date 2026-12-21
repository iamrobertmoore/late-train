// "Did train X run late?" over HTTP, paid per call with x402 on Stellar testnet.
// The same Express app runs locally (server.ts) and as a Vercel function (api/index.js).
import express, { type Express, type Request, type Response, type NextFunction } from "express";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { HTTPFacilitatorClient, type FacilitatorClient } from "@x402/core/server";
import { ExactStellarScheme } from "@x402/stellar/exact/server";
import { answer, chainLookup, parseLateAfter, parseQuery, type Lookup } from "./oracle.js";

export const TESTNET = "stellar:testnet" as const;

export interface ApiConfig {
  /** Who is paid: the market's pool admin on testnet by default. */
  payTo: string;
  /** Price per answer, in dollars of USDC, for example "$0.01". */
  price: string;
  facilitatorUrl: string;
  oracleId: string;
  rpcUrl: string;
  networkPassphrase: string;
  /** Turn payment off (local development only). */
  unpaid: boolean;
}

export const DEFAULT_CONFIG: ApiConfig = {
  payTo: "GA4JS4B2H6U4YUKZTBWASVI3MQC3DJQT5RKUMYFLP47TCRPIXQZAGMBW",
  price: "$0.01",
  facilitatorUrl: "https://x402.org/facilitator",
  oracleId: "CC72VZUDWJ4PSHMB6JQK4GPFKFJNFFM6YJ32QQXQJMK44GK5OU3ZWNRV",
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  unpaid: false,
};

export function configFromEnv(env: Record<string, string | undefined> = process.env): ApiConfig {
  return {
    payTo: env.PAY_TO || DEFAULT_CONFIG.payTo,
    price: env.PRICE || DEFAULT_CONFIG.price,
    facilitatorUrl: env.FACILITATOR_URL || DEFAULT_CONFIG.facilitatorUrl,
    oracleId: env.ORACLE_ID || DEFAULT_CONFIG.oracleId,
    rpcUrl: env.RPC_URL || DEFAULT_CONFIG.rpcUrl,
    networkPassphrase: DEFAULT_CONFIG.networkPassphrase,
    unpaid: env.X402_DISABLED === "1",
  };
}

export const PAID_PATH = "/v1/late";

export function createApp(cfg: ApiConfig, deps: { lookup?: Lookup; facilitator?: FacilitatorClient } = {}): Express {
  const lookup = deps.lookup ?? chainLookup({ rpcUrl: cfg.rpcUrl, networkPassphrase: cfg.networkPassphrase, oracleId: cfg.oracleId, readSource: cfg.payTo });
  const app = express();
  app.disable("x-powered-by");

  app.get("/", (_req, res) => {
    res.json({
      name: "Late Train oracle API",
      ask: `GET ${PAID_PATH}?subject=gb-rail:arr:<rid>:<CRS>  or  GET ${PAID_PATH}?event=<64 hex>`,
      options: { late_after: "seconds that count as late (default 300)" },
      price: cfg.unpaid ? "free (payment disabled)" : `${cfg.price} in testnet USDC per answer, paid with x402`,
      network: TESTNET,
      pay_to: cfg.payTo,
      oracle: cfg.oracleId,
      charged_only_for: "an answer from the oracle; unknown events and bad requests are not charged",
    });
  });

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  // Bad requests are refused before any payment is asked for.
  app.get(PAID_PATH, (req: Request, res: Response, next: NextFunction) => {
    const q = parseQuery(req.query as Record<string, unknown>);
    const lateAfter = parseLateAfter(req.query.late_after);
    if ("error" in q) return void res.status(400).json({ error: q.error });
    if (typeof lateAfter !== "number") return void res.status(400).json({ error: lateAfter.error });
    res.locals.query = { ...q, lateAfter };
    next();
  });

  if (!cfg.unpaid) {
    const facilitator = deps.facilitator ?? new HTTPFacilitatorClient({ url: cfg.facilitatorUrl });
    const server = new x402ResourceServer(facilitator).register(TESTNET, new ExactStellarScheme());
    app.use(
      paymentMiddleware(
        {
          [`GET ${PAID_PATH}`]: {
            accepts: [{ scheme: "exact", price: cfg.price, network: TESTNET, payTo: cfg.payTo }],
            description: "Did this train run late? The Late Train oracle's final answer for one arrival.",
            mimeType: "application/json",
          },
        },
        server,
      ),
    );
  }

  app.get(PAID_PATH, async (_req, res) => {
    const { id, lateAfter } = res.locals.query as { id: Buffer; lateAfter: number };
    try {
      const a = await answer(lookup, cfg.oracleId, id, lateAfter);
      // A 404 is not settled, so the caller is not charged for it.
      if (!a) return void res.status(404).json({ error: "the oracle has no event with this id", event_id: id.toString("hex") });
      res.json(a);
    } catch (e) {
      // Not settled either: a failed read costs nothing.
      res.status(502).json({ error: "could not read the oracle", detail: String((e as Error)?.message ?? e).slice(0, 200) });
    }
  });

  return app;
}
