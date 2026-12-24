import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from "vite";

const HERE = path.dirname(fileURLToPath(import.meta.url));

type Handler = (r: Request) => Promise<Response>;

/** Serves api/drip.ts and api/relay.ts on the dev server, the same handlers Vercel runs in production. */
function devApi(): Plugin {
  return {
    name: "late-train-dev-api",
    configureServer(server: ViteDevServer) {
      for (const name of ["drip", "relay"]) {
        server.middlewares.use(`/api/${name}`, async (req, res) => {
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const mod = (await server.ssrLoadModule(`/api/${name}.ts`)) as { GET?: Handler; POST?: Handler };
          const handler = req.method === "POST" ? mod.POST : req.method === "GET" ? mod.GET : undefined;
          const headers = { "content-type": "application/json", "x-forwarded-for": req.socket.remoteAddress ?? "local" };
          const url = `http://localhost/api/${name}`;
          const response = handler
            ? await handler(new Request(url, req.method === "POST" ? { method: "POST", body: Buffer.concat(chunks), headers } : { headers }))
            : new Response(JSON.stringify({ error: "GET or POST only" }), { status: 405 });
          res.statusCode = response.status;
          res.setHeader("content-type", "application/json");
          res.end(await response.text());
        });
      }
    },
  };
}

/**
 * For my own machine only: I keep my testnet keys in a Stellar CLI wrapper outside this repository. In any
 * other clone that file does not exist, so this does nothing and the keys come from web/.env.local or the
 * shell. The value is held in this process's memory, never written to disk and never sent to the browser.
 */
function loadDevSecret(envName: string, identity: string): void {
  if (process.env[envName]) return;
  const st = path.resolve(HERE, "../../working/bin/st");
  if (!existsSync(st)) return; // everyone but me
  try {
    const secret = execFileSync(st, ["keys", "secret", identity], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (secret.startsWith("S")) process.env[envName] = secret;
  } catch {
    /* no such identity here: that function answers 503 */
  }
}

export default defineConfig(({ command, mode }) => {
  // Secrets may come from the shell or an uncommitted .env.local; they never reach the browser bundle.
  const env = loadEnv(mode, process.cwd(), "");
  for (const k of ["DRIP_SECRET", "SPONSOR_SECRET"]) if (env[k] && !process.env[k]) process.env[k] = env[k];
  if (command === "serve" && mode !== "test") {
    loadDevSecret("SPONSOR_SECRET", "passkey-sponsor");
    loadDevSecret("DRIP_SECRET", "treasury");
  }
  return {
    define: { global: "globalThis" },
    plugins: [devApi()],
  };
});
