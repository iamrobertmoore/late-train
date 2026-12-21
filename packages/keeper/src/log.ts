/** Where log lines go. `stats --json` sends them to stderr so stdout stays pure JSON. */
export const logOut: { stream: NodeJS.WritableStream } = { stream: process.stdout };

/** One line per event, with a UTC timestamp. Never pass secrets here. */
export function log(line: string): void {
  logOut.stream.write(`${new Date().toISOString().slice(0, 19)}Z ${line}\n`);
}
