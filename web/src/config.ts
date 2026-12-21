import deployment from "../../deployments/testnet.json";

export const TESTNET = {
  rpcUrl: deployment.rpcUrl,
  networkPassphrase: deployment.networkPassphrase,
};

export const HORIZON_URL = "https://horizon-testnet.stellar.org";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";

export const CONTRACTS = {
  market: deployment.market,
  /** The day-one market contract, which settled the trains of 21 Dec before v2 took over. */
  marketV1: deployment.marketV1,
  oracle: deployment.eventOracle,
  usdc: deployment.usdc,
  escrow: deployment.arrivalEscrow,
};

/** Circle's testnet USDC, the classic asset behind the `usdc` contract. */
export const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

export const REPORTERS: readonly string[] = deployment.reporters;

/** How often the board reads the chain again. */
export const POLL_MS = 10_000;

/** Testnet USDC has 7 decimals. */
export const USDC_DECIMALS = 7;

const EXPERT = "https://stellar.expert/explorer/testnet";
export const expert = {
  contract: (id: string) => `${EXPERT}/contract/${id}`,
  tx: (hash: string) => `${EXPERT}/tx/${hash}`,
  account: (id: string) => `${EXPERT}/account/${id}`,
};

/** Deployed 21 Dec 2026, tx f0f0effa9fbec1c6a3759dd259ebb75c37f97fdc73566580885d9b6c1e26c364 (first invoke). */
export const HELLO_CONTRACT_ID = "CDOO25M3NPBUHLYKXRFBYMJGCEV3PWETENSO42KLAXQDCQYKYQRF4PJX";
