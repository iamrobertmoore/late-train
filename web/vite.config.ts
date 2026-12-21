import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from "vite";

/** Serves api/drip.ts on the dev server, the same handler Vercel runs in production. */
function devApi(): Plugin {
  return {
    name: "late-train-dev-api",
    configureServer(server: ViteDevServer) {
      server.middlewares.use("/api/drip", async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const mod = (await server.ssrLoadModule("/api/drip.ts")) as { POST: (r: Request) => Promise<Response> };
        const response =
          req.method === "POST"
            ? await mod.POST(new Request("http://localhost/api/drip", { method: "POST", body: Buffer.concat(chunks), headers: { "content-type": "application/json" } }))
            : new Response(JSON.stringify({ error: "POST only" }), { status: 405 });
        res.statusCode = response.status;
        res.setHeader("content-type", "application/json");
        res.end(await response.text());
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // DRIP_SECRET may come from the shell or an uncommitted .env.local; it never reaches the browser bundle.
  const env = loadEnv(mode, process.cwd(), "");
  if (env.DRIP_SECRET && !process.env.DRIP_SECRET) process.env.DRIP_SECRET = env.DRIP_SECRET;
  return {
    define: { global: "globalThis" },
    plugins: [devApi()],
  };
});
