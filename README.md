# 35-buyer crowds, out in 250 slots

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/duwiayuningtiyas572-gif/makefun-pumpfun-dec14-sprint/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/duwiayuningtiyas572-gif/makefun-pumpfun-dec14-sprint/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)

A deterministic paper-trading bot for the make.fun pump.fun 6-hour replay
(10 SOL paper capital, at most 5 open positions, 2-slot latency,
95 + 30 bps curve fees). No real funds are traded.

## Idea

On a bonding curve the durable signal is not a green candle, it is a crowd of
*new* wallets still arriving. A mint pumped by three wallets recycling size is
exit liquidity waiting to happen; a mint being discovered by dozens of fresh
buyers in real time still has its move ahead of it — but only briefly. On the
dev window the signal pays in the first ~250 slots (~100 seconds) and then
decays as early buyers sell into late arrivals. So: buy the fresh crowd, bank
quickly, leave.

## Entry (strict tier)

- At least **35 distinct buyers** among the last 60 trades, and at least
  **10 first-time buyers** among the last 15.
- Buys dominate: ≥62% of the last 60 trades, ≥60% of the last 15, positive
  net SOL flow in both windows, distinct sellers at most 55% of buyers.
- Price has not already gone vertical: at most 1.6× over the last 60 trades.
- Real SOL reserve at least 8 SOL, so the 1%-of-reserve order cap allows a
  meaningful stake: 0.30 SOL base (×1.5 for an exceptionally fresh crowd),
  capped by the reserve rule.
- One entry per mint, ever. Fees punish churn, and a crowd signal is a
  one-shot discovery event.
- Pacing: the final window is 6 hours and the guardrail needs round trips on
  ≥20 distinct mints, so the bot targets ~8 entries/hour; if it falls behind,
  the crowd thresholds loosen in tiers (down to 16 distinct / 4 fresh).
  Selectivity first, guardrail safety always.

## Exit (mechanical, fast)

- Take profit: sell 60% at 1.20× cost, then 70% of the remainder at 1.50×.
- Trailing stop once the peak reaches 1.50×: exit below 78% of peak.
- Hard stop-loss at 0.82× cost.
- Dead-money exit after 125 slots if still under water; hard time stop at
  250 slots regardless — the slot is worth more than the hope.

## Dev-window grade (local, kit tooling)

Graded with the competition kit's `grade-local` (process driver) on the
published 24-hour dev window:

- **Net PnL +1.059 SOL** on 10 SOL paper capital (+10.6%)
- 345 fills over **131 coins** (131 round trips), win rate 49.6%
- Max drawdown **4.0%** — guardrails met (≥20 mints, ≤50% drawdown)
- At 2× fees the same run still nets +0.407 SOL; without its 3 best coins it
  still nets +0.54 SOL, so the result is breadth, not one lucky mint.

The dev window is one sample, not a forecast: the final is scored on a fresh
6-hour window that does not exist yet. Honest stress check: on 20 block
surrogates rebuilt from the dev window (`grade-local --stress 20`) the median
net PnL is −0.97 SOL (p10 −1.78, p90 −0.30; 20 of 20 lost money, dev score
above 20 of 20) — the dev result depends on this window's particular coins,
and a losing final is entirely possible.

## Layout

- `main.ts` — entrypoint the grader runs (`node main.ts`)
- `strategy.ts` — the strategy and its parameters
- `vendor/makefun-bot.ts` — the kit SDK shim, vendored byte for byte

Entered on [make.fun](https://make.fun/?ref=duwi-ayuningtiyas)
