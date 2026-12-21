#!/usr/bin/env node
// Late Train MCP server over stdio. Logs go to stderr; stdout carries the protocol.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createChain } from "./chain.js";
import { isTestnet, loadConfig } from "./config.js";
import { buildServer } from "./server.js";

const cfg = loadConfig();
const secret = process.env.LATE_TRAIN_SECRET || undefined;
const server = buildServer(createChain(cfg), cfg, secret);
await server.connect(new StdioServerTransport());
console.error(
  `late-train MCP ready: market ${cfg.marketId}, ${isTestnet(cfg) ? "testnet" : "NOT testnet (back disabled)"}, back ${secret ? "enabled" : "disabled (no LATE_TRAIN_SECRET)"}`,
);
