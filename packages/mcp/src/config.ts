// Network and contract settings. Defaults are the testnet deployment in
// deployments/testnet.json; every value can be overridden from the environment.

export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

export interface Config {
  rpcUrl: string;
  networkPassphrase: string;
  marketId: string;
  oracleId: string;
  usdcId: string;
  /** Largest stake `back` will send, in token units (7 decimals). */
  maxStake: bigint;
}

export const DEFAULTS = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: TESTNET_PASSPHRASE,
  marketId: "CB3UFFLOOYUNLLBOVWPAP6VEBDOKZDKBBM34BZPYMY75NX6B674N3OI3",
  oracleId: "CC72VZUDWJ4PSHMB6JQK4GPFKFJNFFM6YJ32QQXQJMK44GK5OU3ZWNRV",
  usdcId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
} as const;

/** 1 USDC. The agent's operator cannot raise this from the environment. */
export const STAKE_CAP = 10_000_000n;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  return {
    rpcUrl: env.LATE_TRAIN_RPC_URL || DEFAULTS.rpcUrl,
    networkPassphrase: env.LATE_TRAIN_NETWORK_PASSPHRASE || DEFAULTS.networkPassphrase,
    marketId: env.LATE_TRAIN_MARKET_ID || DEFAULTS.marketId,
    oracleId: env.LATE_TRAIN_ORACLE_ID || DEFAULTS.oracleId,
    usdcId: env.LATE_TRAIN_USDC_ID || DEFAULTS.usdcId,
    maxStake: STAKE_CAP,
  };
}

export function isTestnet(cfg: Pick<Config, "networkPassphrase">): boolean {
  return cfg.networkPassphrase === TESTNET_PASSPHRASE;
}
