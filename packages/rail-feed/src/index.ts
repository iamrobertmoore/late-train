export * from './types.ts';
export * from './time.ts';
export { MarketplaceSource, type MarketplaceOptions } from './marketplace.ts';
export { RelaySource, RELAY_URL, type RelayOptions } from './relay.ts';
export { TrustSource, BackedUpSource, uidOf, type TrustMessage } from './trust.ts';
export { openTrust, trustEnv, type TrustEnv, type TrustStream } from './trust-stream.ts';
export { STANOX } from './stanox.ts';
export { isDividing, stopState, callAt, stopsOf } from './darwin.ts';

/** Attribution required when showing this data. */
export const ATTRIBUTION = 'Powered by National Rail Enquiries';
/** Attribution for the TRUST movements, as their licence asks. */
export const TRUST_ATTRIBUTION = 'Contains public sector information licensed under the Open Government Licence v3.0.';
