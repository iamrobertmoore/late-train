#!/usr/bin/env node
// pnpm keeper <command> [options]. See packages/keeper/README.md.
import { parseArgs } from 'node:util';
import { Chain, short } from './chain.ts';
import { OPEN_DEFAULTS, loadDeployment, statePath } from './config.ts';
import { Keeper } from './keeper.ts';
import { log } from './log.ts';
import { parseUsdc } from './pick.ts';
import { emptyState, loadState } from './state.ts';

const USAGE = `usage: pnpm keeper <command> [options]

  open                 open markets on trains due 10 to 40 min from now (up to --max taking stakes)
  report --as a|b      report arrivals: a reads only the marketplace, b only the relay
  settle               settle every market whose oracle outcome is final; refund any with no outcome 6 h after closing
  tick                 open, report a, report b, settle, once
  loop                 tick every --interval seconds until stopped
  scan                 show the trains open would pick now, without opening
  rebuild              rebuild the local state file from chain
  status               list the markets in the state file
  back <market> <late|on-time> <usdc> [--identity treasury]
                       stake on a market (testnet USDC)

options: --max N (default ${OPEN_DEFAULTS.max})  --interval S (default 60)  --stations BHM,MAN,...
         --min M --max-minutes M (arrival window, default ${OPEN_DEFAULTS.minMinutes} to ${OPEN_DEFAULTS.maxMinutes})`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      as: { type: 'string' },
      max: { type: 'string' },
      interval: { type: 'string' },
      stations: { type: 'string' },
      min: { type: 'string' },
      'max-minutes': { type: 'string' },
      identity: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [cmd, ...rest] = positionals;
  if (!cmd || values.help) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  const dep = loadDeployment();
  const path = statePath();
  const existing = loadState(path, dep.eventOracle, dep.market);
  const state = existing ?? emptyState(dep.eventOracle, dep.market);
  const keeper = new Keeper(new Chain(dep), state, path, {
    stations: values.stations?.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean),
    minMinutes: values.min ? Number(values.min) : undefined,
    maxMinutes: values['max-minutes'] ? Number(values['max-minutes']) : undefined,
  });
  if (!existing && cmd !== 'rebuild') {
    log(`no state file at ${path}; rebuilding from chain first`);
    await keeper.rebuild();
  }
  const max = values.max ? Number(values.max) : OPEN_DEFAULTS.max;
  switch (cmd) {
    case 'open':
      await keeper.open(max);
      break;
    case 'report': {
      const who = values.as;
      if (who !== 'a' && who !== 'b') throw new Error('report needs --as a or --as b');
      await keeper.report(who);
      break;
    }
    case 'settle':
      await keeper.settle();
      break;
    case 'tick':
      await keeper.tick(max);
      break;
    case 'loop':
      await keeper.loop(max, values.interval ? Number(values.interval) : 60);
      break;
    case 'scan':
      await keeper.scan(max);
      break;
    case 'rebuild':
      await keeper.rebuild();
      break;
    case 'status':
      keeper.status();
      break;
    case 'back': {
      const [market, side, amount] = rest;
      if (!market || (side !== 'late' && side !== 'on-time') || !amount) throw new Error('usage: keeper back <market> <late|on-time> <usdc>');
      await keeper.back(Number(market), side, parseUsdc(amount), values.identity);
      break;
    }
    default:
      throw new Error(`unknown command "${cmd}"\n${USAGE}`);
  }
}

main().catch((e) => {
  log(`error: ${short(e)}`);
  process.exit(1);
});
