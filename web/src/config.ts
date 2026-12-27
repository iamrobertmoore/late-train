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
  /** The first arrival escrow. It had no refund time, so it takes no new deals; all it held has been released. */
  escrowV1: deployment.arrivalEscrowV1,
  /** Runs made-up reads through the oracle in one simulated call. Holds nothing, and fails if sent for real. */
  rehearsal: deployment.rehearsal,
};

/** Deals below this id are on the first escrow; the one in use carried on from here. */
export const FIRST_DEAL: number = deployment.arrivalEscrowFirstDeal;

/** The escrow contract a deal is on. */
export const escrowOf = (id: number): string => (id < FIRST_DEAL ? CONTRACTS.escrowV1 : CONTRACTS.escrow);

/** Circle's testnet USDC, the classic asset behind the `usdc` contract. */
export const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

/** A test account to leave a practice deposit with. It is the one that gives new visitors their testnet USDC, so what it is paid goes back out. */
export const PRACTICE_VENUE: string = deployment.practiceVenue;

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

/** The same transaction from Stellar's own API, which has it as soon as the ledger closes. The explorer can run minutes behind. */
export const horizonTx = (hash: string) => `${HORIZON_URL}/transactions/${hash}`;

