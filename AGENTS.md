# How to run

Run instructions for anyone, human or tool, working in this repository.

## Setup

- Node 22 or newer and pnpm.
- Rust (stable) with `rustup target add wasm32v1-none`.
- Stellar CLI to build and deploy contracts (`brew install stellar-cli`).

## Commands

| Task | Command |
|---|---|
| Start the demo | `pnpm install && pnpm dev`, then open http://localhost:5173 |
| Contract tests | `cargo test` |
| Build contracts to wasm | `stellar contract build` (output in `target/wasm32v1-none/release/`) |
| Web build and tests | `pnpm build && pnpm test` |
| Live testnet test | `LIVE=1 pnpm test` |

## Layout

- `contracts/<name>/`: Soroban contracts, each with `src/lib.rs` and `src/test.rs`.
- `packages/<name>-client/`: TypeScript clients generated with `stellar contract bindings typescript`.
- `web/`: the site (Vite, TypeScript).
