export * from './types.ts';
export * from './time.ts';
export { MarketplaceSource, type MarketplaceOptions } from './marketplace.ts';
export { RelaySource, RELAY_URL, type RelayOptions } from './relay.ts';
export { isDividing, stopState, callAt, stopsOf } from './darwin.ts';

/** Attribution required when showing this data. */
export const ATTRIBUTION = 'Powered by National Rail Enquiries';
