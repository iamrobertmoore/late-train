/**
 * What each deposit is for, in the words of the link it answered. The chain holds no such words, so this browser keeps
 * the ones it has seen: a venue that opens a guest's deposit page finds the booking named in its own list afterwards.
 */
const KEY = "late-train.bookings";
const MOST = 200;

function all(): Record<string, string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function nameBooking(id: number, what: string): void {
  try {
    const kept = Object.entries({ ...all(), [id]: what }).slice(-MOST);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Private windows can refuse storage. The list then shows the train alone.
  }
}

export function bookingName(id: number): string | undefined {
  const v = all()[id];
  return typeof v === "string" ? v : undefined;
}
