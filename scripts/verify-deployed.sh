#!/usr/bin/env bash
# Checks that the contracts on testnet run the code in this repository.
#
# Builds every contract with `stellar contract build`, hashes each wasm (SHA-256), reads
# the wasm hash of each deployed contract from the network, and prints match or mismatch
# per contract. Contract ids come from deployments/testnet.json.
#
# Usage: scripts/verify-deployed.sh            (needs rustc 1.98.1, stellar-cli 30.1.0, jq, a full clone, network access)
#        STELLAR=/path/to/stellar scripts/verify-deployed.sh
# Exit status: 0 when every contract matches, 1 otherwise. Market v1 is superseded by v2;
# it is checked against the commit it was deployed from (1b814e9), built in a temp folder.
set -euo pipefail

cd "$(dirname "$0")/.."
STELLAR="${STELLAR:-stellar}"
DEPLOY=deployments/testnet.json
RPC=$(jq -r .rpcUrl "$DEPLOY")
PASS=$(jq -r .networkPassphrase "$DEPLOY")
WASM=target/wasm32v1-none/release

sha() {
  if command -v shasum >/dev/null; then shasum -a 256 "$1" | cut -d' ' -f1; else sha256sum "$1" | cut -d' ' -f1; fi
}

# Builds the contracts as they were at commit $1 and prints the folder holding the wasm.
build_at() {
  local dir
  dir=$(mktemp -d)
  git archive "$1" -- Cargo.toml Cargo.lock contracts | tar -x -C "$dir"
  (cd "$dir" && "$STELLAR" contract build >/dev/null 2>&1) || { echo "build of $1 failed" >&2; exit 1; }
  echo "$dir/$WASM"
}

echo "Building contracts ($("$STELLAR" --version | head -1), $(rustc --version))"
# The same source gives different bytes on another compiler, so say so before calling anything a mismatch.
WANT=1.98.1
case "$(rustc --version)" in "rustc $WANT "*) same=1 ;; *) same=0; echo "Note: the deployed contracts were built with rustc $WANT. Another version can give different bytes: rustup toolchain install $WANT --target wasm32v1-none, then RUSTUP_TOOLCHAIN=$WANT $0" ;; esac
"$STELLAR" contract build >/dev/null 2>&1 || { echo "build failed: run 'stellar contract build' to see why"; exit 1; }

# name | crate wasm | contract id | commit it was deployed from (empty: this checkout)
rows=(
  "event-oracle|event_oracle|$(jq -r .eventOracle "$DEPLOY")|"
  "market (v2)|market|$(jq -r .market "$DEPLOY")|"
  "arrival-escrow|arrival_escrow|$(jq -r .arrivalEscrow "$DEPLOY")|"
  "arrival-escrow (v1)|arrival_escrow|$(jq -r .arrivalEscrowV1 "$DEPLOY")|ae0e794"
  "rehearsal|rehearsal|$(jq -r .rehearsal "$DEPLOY")|"
  "market (v1, superseded)|market|$(jq -r .marketV1 "$DEPLOY")|1b814e9"
)

fail=0
printf '\n%-24s %-9s %-10s %-16s %-16s %s\n' contract result source built deployed id
for row in "${rows[@]}"; do
  IFS='|' read -r name crate id commit <<<"$row"
  if [ "$commit" != "" ]; then
    built=$(sha "$(build_at "$commit")/$crate.wasm")
  else
    built=$(sha "$WASM/$crate.wasm")
  fi
  deployed=$("$STELLAR" contract info hash --id "$id" --rpc-url "$RPC" --network-passphrase "$PASS" 2>/dev/null || echo "unreachable")
  if [ "$built" = "$deployed" ]; then
    result=match
  else
    result=MISMATCH
    fail=1
  fi
  printf '%-24s %-9s %-10s %-16s %-16s %s\n' "$name" "$result" "${commit:-checkout}" "${built:0:16}" "${deployed:0:16}" "$id"
done

echo
if [ "$fail" = 0 ]; then
  echo "Every contract on testnet matches the wasm built from its source."
else
  if [ "$same" = 1 ]; then echo "At least one contract does not match its source (see MISMATCH above)."
  else echo "At least one hash differs. This was not built with rustc $WANT, so try that version before reading anything into it."; fi
fi
exit "$fail"
