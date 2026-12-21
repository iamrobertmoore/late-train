// Local server: node dist/server.js (PORT, default 4021).
import { configFromEnv, createApp, PAID_PATH } from "./app.js";

const cfg = configFromEnv();
const port = Number(process.env.PORT || 4021);
createApp(cfg).listen(port, () => {
  console.log(`Late Train oracle API on http://localhost:${port}${PAID_PATH} (${cfg.unpaid ? "unpaid" : `${cfg.price} USDC per answer via ${cfg.facilitatorUrl}, paid to ${cfg.payTo}`})`);
});
