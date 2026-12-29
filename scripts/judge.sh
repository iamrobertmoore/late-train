#!/usr/bin/env bash
# One command for a judge. Needs Node 24 and pnpm; no keys, no rail licence, nothing is sent.
#   1. every transaction in the README and docs/EVIDENCE.md exists on testnet and succeeded (Horizon)
#   2. what the market and oracle contracts hold now, read from the chain
#   3. every test: contracts (if cargo is installed) and every package
# Not run here: rebuilding the deployed contracts (scripts/verify-deployed.sh) and mutation testing (AGENTS.md).
# Every step runs even if an earlier one fails. Exits 1 if any of them failed.
set -euo pipefail
cd "$(dirname "$0")/.."

logs="$(mktemp -d -t late-train-judge.XXXXXX)"
cargo_pid=""
cleanup() {
  if [ -n "$cargo_pid" ]; then kill "$cargo_pid" 2>/dev/null || true; fi
  rm -rf "$logs"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

failed=""
fail() { failed="$failed  $1"$'\n'; echo "FAILED: $1"; }
say() { printf '[%3d s] %s\n' "$SECONDS" "$1"; }

node_major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$node_major" -lt 24 ]; then
  echo "This needs Node 24 or newer, which runs the TypeScript files directly. Found: $(node -v 2>/dev/null || echo none)."
  exit 1
fi

if ! command -v cargo >/dev/null; then
  echo "This takes about 1 minute. cargo is not installed, so the contract tests will be skipped."
elif [ -d target/debug/deps ]; then
  echo "This takes about 1 minute."
else
  echo "This takes 2 to 5 minutes on a fresh clone (longer if the crates have to be downloaded on a slow line), most of it compiling the contracts and their tests."
fi

# The contracts compile and test in the background, at low priority, while the rest runs.
if command -v cargo >/dev/null; then
  nice -n 10 cargo test --no-fail-fast >"$logs/cargo" 2>&1 &
  cargo_pid=$!
fi

echo
echo "== 1. Cited transactions on testnet"
node scripts/verify-evidence.mjs || fail "cited transactions (section 1)"

echo
echo "== 2. The record, read from the chain"
say "installing packages and building the contract clients"
pnpm install --frozen-lockfile --silent || { fail "pnpm install"; exit 1; }
if ! pnpm -s build:clients >"$logs/build" 2>&1; then cat "$logs/build"; fail "building the packages"; fi
KEEPER_STATE="$logs/state.json" ST_BIN=/nonexistent node packages/keeper/src/cli.ts stats || fail "reading the record (section 2)"

echo
echo "== 3. Tests"
say "running the package tests"
# The longer timeout is for slow machines: the compiler may still be busy.
if pnpm -r --no-bail --if-present test --testTimeout=60000 >"$logs/packages" 2>&1; then ok=1; else ok=""; fi
grep -E "Tests +[0-9]" "$logs/packages" || ok=""
if [ -z "$ok" ]; then
  grep -E " FAIL |Error: |ERR_PNPM" "$logs/packages" | head -40 || tail -40 "$logs/packages"
  fail "package tests (run: pnpm test)"
fi

if [ -n "$cargo_pid" ]; then
  say "running the contract tests"
  waited=0
  while kill -0 "$cargo_pid" 2>/dev/null; do
    sleep 1
    waited=$((waited + 1))
    if [ $((waited % 15)) -eq 0 ]; then say "still going: $(grep -E '^ +(Compiling|Running)|^test ' "$logs/cargo" | tail -1 | sed 's/^ *//' | cut -c1-90)"; fi
  done
  if wait "$cargo_pid"; then ok=1; else ok=""; fi
  cargo_pid=""
  # One line per crate that has tests.
  awk '/Running / { n = $NF; sub(/.*\//, "", n); sub(/-[0-9a-f]+\)$/, "", n); gsub(/_/, "-", n) }
       /^test result/ && !/ 0 passed; 0 failed/ { sub(/; 0 measured.*/, ""); printf "contracts/%s %s\n", n, $0 }' "$logs/cargo"
  grep -q "^test result: ok" "$logs/cargo" || ok=""
  if [ -z "$ok" ]; then
    grep -E "^error|FAILED|panicked|^    [a-z_:]+$" "$logs/cargo" | head -40 || tail -40 "$logs/cargo"
    fail "contract tests (run: cargo test)"
  fi
else
  echo "cargo is not installed: contract tests skipped"
fi

echo
if [ -n "$failed" ]; then
  printf 'Finished in %d s. These failed:\n%s' "$SECONDS" "$failed"
  exit 1
fi
if command -v cargo >/dev/null; then echo "Finished in $SECONDS s. Everything passed."; else echo "Finished in $SECONDS s. Everything that ran passed; the contract tests need cargo."; fi
echo "To check the deployed wasm matches this source (needs Rust and stellar-cli): scripts/verify-deployed.sh"
