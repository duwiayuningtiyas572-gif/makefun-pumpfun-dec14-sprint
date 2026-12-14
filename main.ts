// Pump.fun 6H Paper Sprint (Dec 14) entry: fresh-crowd momentum.
// The grader runs `node /bot/main.ts` (hello, batch, orders per slot); the
// strategy lives in strategy.ts and the SDK shim is vendored byte for byte
// from the competition kit (vendor/makefun-bot.ts).

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
