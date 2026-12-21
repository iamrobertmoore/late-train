/** One line per event, with a UTC timestamp. Never pass secrets here. */
export function log(line: string): void {
  process.stdout.write(`${new Date().toISOString().slice(0, 19)}Z ${line}\n`);
}
