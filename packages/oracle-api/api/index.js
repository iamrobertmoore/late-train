// Vercel function: every path is rewritten here (vercel.json) and served by the same app.
// Build first (`pnpm build`) so dist/ exists.
import { configFromEnv, createApp } from "../dist/app.js";

export default createApp(configFromEnv());
