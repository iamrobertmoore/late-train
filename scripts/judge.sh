#!/usr/bin/env bash
# One command for a judge. Needs Node 24 and pnpm; no keys, no rail licence, nothing is sent.
#   1. every README transaction exists on testnet and succeeded (Horizon)
#   2. what the market and oracle contracts hold now, read from the chain
#   3. every test: contracts (if cargo is installed) and every package
set -euo pipefail
cd "$(dirname "$0")/.."
echo "== 1. README evidence on testnet"
node scripts/verify-evidence.mjs
echo
echo "== 2. The record, read from the chain"
pnpm install --frozen-lockfile --silent
pnpm -s build:clients >/dev/null
state="$(mktemp -t late-train-judge.XXXXXX)"; rm -f "$state"
KEEPER_STATE="$state" ST_BIN=/nonexistent node packages/keeper/src/cli.ts stats 2>/dev/null
rm -f "$state"
echo
echo "== 3. Tests"
if command -v cargo >/dev/null; then cargo test --quiet 2>&1 | grep -E "^test result" ; else echo "cargo not installed: skipping contract tests"; fi
pnpm -r --if-present test 2>&1 | grep -E "Tests +[0-9]" 
echo
echo "To check the deployed wasm matches this source (needs Rust and stellar-cli): scripts/verify-deployed.sh"
