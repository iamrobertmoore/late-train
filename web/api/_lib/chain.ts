/**
 * Testnet addresses the server functions need. Kept here rather than imported from
 * `deployments/testnet.json` so each function bundles on its own; a unit test checks they match.
 */
export const RPC_URL = "https://soroban-testnet.stellar.org";
export const PASSPHRASE = "Test SDF Network ; September 2015";

/** The market contract: `back`, `deposit` and `withdraw` are the calls a passkey account makes. */
export const MARKET = "CAOBLTO4MM6K7JHHIICKJJMHM4FANJ74CHT4Y3IELR7W5B2NP4HCTWVF";
/** The arrival escrow: a passkey account `lock`s USDC for one train; anyone may `release` one that is decided or past its refund time. */
export const ARRIVAL_ESCROW = "CBZ3B2Z5XINTNRHCEZZF7KLV3PYPUXVQKTIVLFTIV6KFYJPD77UMPDXC";
/** Circle's testnet USDC, as its Stellar Asset Contract. */
export const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

/** OpenZeppelin stellar-accounts v0.8.0 smart account build, the one Smart Account Kit 0.11 deploys. */
export const ACCOUNT_WASM_HASH = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
/** The WebAuthn (secp256r1) verifier the passkey signer points at. */
export const WEBAUTHN_VERIFIER = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";
/** The kit's shared deterministic deployer. It signs the deploy auth entry and never pays. */
export const SHARED_DEPLOYER = "GAAH4OT36RRCCAGKARGPN2HLHT2NOBVFHO4GUHA6CF7UKQ4MMV24WQ4N";
