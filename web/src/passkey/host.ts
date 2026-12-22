/**
 * Where passkeys may be made. A passkey belongs to one RP ID (a hostname) for good, so the site
 * offers passkeys only on hosts whose RP ID will not change: `localhost` in development and the
 * production host. Anywhere else (a Vercel preview URL, a tunnel) shows the test account only,
 * because a passkey made there would not work on the real site.
 */
export const PRODUCTION_HOST = "late-train-uk.vercel.app";

export interface PasskeyHost {
  rpId: string;
  allowedOrigins: string[];
}

/** The RP ID and allowed origins for this page, or undefined when passkeys are not offered here. */
export function passkeyHost(loc: { hostname: string; origin: string; protocol: string }): PasskeyHost | undefined {
  if (loc.hostname === "localhost") return { rpId: "localhost", allowedOrigins: [loc.origin] };
  if (loc.hostname === PRODUCTION_HOST && loc.protocol === "https:") {
    return { rpId: PRODUCTION_HOST, allowedOrigins: [`https://${PRODUCTION_HOST}`] };
  }
  return undefined;
}
