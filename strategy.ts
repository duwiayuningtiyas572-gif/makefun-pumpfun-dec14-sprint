// Fresh-crowd momentum for the pump.fun 6-hour paper sprint.
//
// Thesis: on a bonding curve, the durable signal is not a green candle, it is a
// crowd of *new* wallets still arriving. A mint where dozens of distinct buyers
// showed up in the last 60 trades and fresh wallets keep appearing in the last
// 15 is being discovered in real time; a mint pumped by three wallets recycling
// size is exit liquidity waiting to happen. So entry demands breadth (distinct
// buyers), freshness (first-time buyers), buy dominance and positive net flow,
// while refusing prices that already went vertical (extension cap).
//
// Exits are mechanical and fast: on the dev window the crowd signal pays in
// the first ~250 slots (~100 seconds) and then decays as early buyers sell
// into late arrivals, so staged take-profits bank the discovery move, a hard
// stop-loss cuts a crowd that was really distribution, and a short time stop
// frees the slot (only 5 concurrent positions) for the next crowd. One entry
// per mint, ever: fees
// (95 + 30 bps plus tx) punish churn, and a mint's crowd signal is a one-shot
// discovery event.
//
// Pacing: the final window is 6 hours and the guardrail needs round trips on
// at least 20 distinct mints, so the bot targets roughly eight entries an hour
// (fast exits recycle the five slots quickly).
// If it falls behind that pace the crowd thresholds loosen in tiers; if it is
// on pace they stay strict. Selectivity first, guardrail safety always.

import {
  LAMPORTS_PER_SOL,
  type Bot,
  type BotState,
  type OrderInput,
} from './vendor/makefun-bot.ts';

export interface Params {
  /** Distinct buyers required among the last 60 trades. */
  distinctBuyers60: number;
  /** First-time buyers required among the last 15 trades. */
  freshBuyers15: number;
  /** Minimum share of buys among the last 60 trades. */
  buyShare60: number;
  /** Minimum share of buys among the last 15 trades. */
  buyShare15: number;
  /** Refuse entry when price already multiplied by more than this over 60 trades. */
  maxExtension60: number;
  /** Minimum real SOL reserve (lamports) so the 1% order cap allows a real stake. */
  minRealReserveSol: number;
  /** Base stake in SOL, capped by the per-order reserve cap. */
  stakeSol: number;
  /** Stake multiplier for an exceptionally fresh crowd. */
  strongStakeMult: number;
  /** First take-profit: sell tp1Frac of the position at this value/cost ratio. */
  tp1Ratio: number;
  tp1Frac: number;
  /** Second take-profit on the remainder. */
  tp2Ratio: number;
  tp2Frac: number;
  /** Hard stop-loss value/cost ratio. */
  stopRatio: number;
  /** Trailing stop: once peak ratio reaches trailArm, exit below peak*trailKeep. */
  trailArm: number;
  trailKeep: number;
  /** Time stop in slots (~0.4 s each). */
  maxHoldSlots: number;
  /** Dead-money exit: after this many slots, leave if ratio is under deadRatio. */
  deadSlots: number;
  deadRatio: number;
  /** Entries per hour the pacing tiers aim for. */
  pacePerHour: number;
}

export const DEFAULT_PARAMS: Params = {
  distinctBuyers60: 35,
  freshBuyers15: 10,
  buyShare60: 0.62,
  buyShare15: 0.6,
  maxExtension60: 1.6,
  minRealReserveSol: 8,
  stakeSol: 0.3,
  strongStakeMult: 1.5,
  tp1Ratio: 1.2,
  tp1Frac: 0.6,
  tp2Ratio: 1.5,
  tp2Frac: 0.7,
  stopRatio: 0.82,
  trailArm: 1.5,
  trailKeep: 0.78,
  maxHoldSlots: 250,
  deadSlots: 125,
  deadRatio: 1.0,
  pacePerHour: 8,
};

interface TradeMark {
  user: string;
  isBuy: boolean;
  fresh: boolean;
  sol: number;
  price: number;
}

interface MintWatch {
  createdSlot: number;
  seenBuyers: Set<string>;
  recent: TradeMark[];
  entered: boolean;
  complete: boolean;
}

interface HeldInfo {
  entrySlot: number;
  peakRatio: number;
  tp1Done: boolean;
  tp2Done: boolean;
}

const WINDOW = 60;
const RECENT = 15;

function priceOf(state: BotState, mint: string): number {
  const c = state.curves.get(mint);
  if (!c || c.virtual_token_reserves === 0n) return 0;
  return Number(c.virtual_quote_reserves) / Number(c.virtual_token_reserves);
}

export function createStrategy(params: Params): Bot {
  const watches = new Map<string, MintWatch>();
  const held = new Map<string, HeldInfo>();
  let firstBlockTime: number | null = null;
  let lastBlockTime: number | null = null;
  let enteredCount = 0;

  function watch(mint: string, slot: number): MintWatch {
    let w = watches.get(mint);
    if (!w) {
      w = { createdSlot: slot, seenBuyers: new Set(), recent: [], entered: false, complete: false };
      watches.set(mint, w);
    }
    return w;
  }

  /** Loosening tier from pacing deficit: 0 strict, 1..3 progressively looser. */
  function tier(): number {
    if (firstBlockTime === null || lastBlockTime === null) return 0;
    const hours = Math.max(0, (lastBlockTime - firstBlockTime) / 3600);
    if (hours < 0.75) return 0;
    const deficit = params.pacePerHour * hours - enteredCount;
    if (deficit > 15) return 3;
    if (deficit > 9) return 2;
    if (deficit > 4) return 1;
    return 0;
  }

  interface Signal {
    mint: string;
    score: number;
    strong: boolean;
  }

  function evaluate(state: BotState, mint: string, w: MintWatch): Signal | null {
    if (w.entered || w.complete || w.recent.length < WINDOW) return null;
    const curve = state.curves.get(mint);
    if (!curve || curve.complete) return null;
    const t = tier();
    const needDistinct = params.distinctBuyers60 - [0, 7, 13, 19][t];
    const needFresh = params.freshBuyers15 - [0, 2, 4, 6][t];
    const needBuyShare = params.buyShare60 - [0, 0.03, 0.05, 0.07][t];

    const buyers = new Set<string>();
    const sellers = new Set<string>();
    let buys = 0;
    let netSol = 0;
    for (const m of w.recent) {
      if (m.isBuy) {
        buys += 1;
        buyers.add(m.user);
        netSol += m.sol;
      } else {
        sellers.add(m.user);
        netSol -= m.sol;
      }
    }
    if (buyers.size < needDistinct) return null;
    if (sellers.size > buyers.size * 0.55) return null;
    if (buys / WINDOW < needBuyShare) return null;
    if (netSol <= 0) return null;

    const tail = w.recent.slice(-RECENT);
    let fresh = 0;
    let tailBuys = 0;
    let tailNet = 0;
    for (const m of tail) {
      if (m.isBuy) {
        tailBuys += 1;
        tailNet += m.sol;
        if (m.fresh) fresh += 1;
      } else {
        tailNet -= m.sol;
      }
    }
    if (fresh < needFresh) return null;
    if (tailBuys / RECENT < params.buyShare15) return null;
    if (tailNet <= 0) return null;

    const priceNow = w.recent[w.recent.length - 1].price;
    const priceThen = w.recent[0].price;
    if (priceThen > 0 && priceNow / priceThen > params.maxExtension60) return null;
    if (Number(curve.real_quote_reserves) < params.minRealReserveSol * 1e9) return null;

    const score = buyers.size + fresh * 3 + tailBuys;
    const strong = fresh >= params.freshBuyers15 + 3 && buyers.size >= params.distinctBuyers60 + 8;
    return { mint, score, strong };
  }

  return {
    onBatch(state, batch) {
      const orders: OrderInput[] = [];
      const signals: Signal[] = [];
      const touched = new Set<string>();

      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstBlockTime === null) firstBlockTime = e.block_time;
          lastBlockTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          watch(e.mint, e.slot);
        } else if (e.event === 'CompleteEvent') {
          watch(e.mint, e.slot).complete = true;
        } else {
          const w = watch(e.mint, e.slot);
          const fresh = e.is_buy && !w.seenBuyers.has(e.user);
          if (e.is_buy) w.seenBuyers.add(e.user);
          w.recent.push({
            user: e.user,
            isBuy: e.is_buy,
            fresh,
            sol: Number(BigInt(e.quote_amount)) / 1e9,
            price: priceOf(state, e.mint),
          });
          if (w.recent.length > WINDOW) w.recent.shift();
          touched.add(e.mint);
        }
      }

      // Fills bookkeeping: remember when a position opened.
      for (const f of batch.fills) {
        if (f.status === 'filled' && f.side === 'buy' && !held.has(f.mint)) {
          held.set(f.mint, { entrySlot: batch.slot, peakRatio: 1, tp1Done: false, tp2Done: false });
        }
      }
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint)) held.delete(mint);
      }

      const pendingSell = new Set<string>();
      const pendingBuy = new Set<string>();
      for (const p of state.pending.values()) {
        if (p.order.side === 'sell') pendingSell.add(p.order.mint);
        else pendingBuy.add(p.order.mint);
      }

      // ---- exits first: freeing a slot matters more than a new entry ----
      for (const [mint, pos] of state.positions) {
        if (pendingSell.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (!curve || curve.complete || pos.cost_lamports === 0n) continue;
        const info = held.get(mint) ?? { entrySlot: batch.slot, peakRatio: 1, tp1Done: false, tp2Done: false };
        held.set(mint, info);
        const price = priceOf(state, mint);
        if (price <= 0) continue;
        const ratio = (price * Number(pos.token_amount)) / Number(pos.cost_lamports);
        if (ratio > info.peakRatio) info.peakRatio = ratio;
        const age = batch.slot - info.entrySlot;

        let sellFrac = 0;
        let slippage = 1500;
        if (ratio <= params.stopRatio) {
          sellFrac = 1;
          slippage = 3000;
        } else if (info.peakRatio >= params.trailArm && ratio <= info.peakRatio * params.trailKeep) {
          sellFrac = 1;
        } else if (age >= params.maxHoldSlots) {
          sellFrac = 1;
        } else if (age >= params.deadSlots && ratio < params.deadRatio) {
          sellFrac = 1;
        } else if (!info.tp2Done && ratio >= params.tp2Ratio) {
          sellFrac = params.tp2Frac;
          info.tp2Done = true;
          info.tp1Done = true;
        } else if (!info.tp1Done && ratio >= params.tp1Ratio) {
          sellFrac = params.tp1Frac;
          info.tp1Done = true;
        }
        if (sellFrac > 0) {
          const tokens =
            sellFrac >= 1
              ? pos.token_amount
              : (pos.token_amount * BigInt(Math.round(sellFrac * 1000))) / 1000n;
          if (tokens > 0n) {
            orders.push({ side: 'sell', mint, token_amount: tokens, max_slippage_bps: slippage });
            pendingSell.add(mint);
          }
        }
      }

      // ---- entries: freshest crowds first, within slot/cash/order caps ----
      for (const mint of touched) {
        if (state.positions.has(mint) || pendingBuy.has(mint)) continue;
        const sig = evaluate(state, mint, watches.get(mint)!);
        if (sig) signals.push(sig);
      }
      signals.sort((a, b) => b.score - a.score);

      const caps = state.hello.caps;
      let slots = caps.max_open_positions - state.committedPositionCount();
      // A full exit decided this batch frees its slot only after the fill, so
      // it does not count here; committedPositionCount is the safe number.
      let free = state.freeCashLamports();
      const tx = state.txFeeLamports();
      for (const sig of signals) {
        if (slots <= 0 || orders.length >= caps.max_orders_per_batch) break;
        const cap = state.maxBuyLamports(sig.mint);
        const wanted = BigInt(
          Math.round(params.stakeSol * (sig.strong ? params.strongStakeMult : 1) * 1e9),
        );
        const amount = cap < wanted ? (cap * 98n) / 100n : wanted;
        if (amount < LAMPORTS_PER_SOL / 20n) continue; // under 0.05 SOL: not worth fees
        if (free < amount + tx) continue;
        orders.push({ side: 'buy', mint: sig.mint, quote_lamports: amount, max_slippage_bps: 800 });
        watches.get(sig.mint)!.entered = true;
        enteredCount += 1;
        free -= amount + tx;
        slots -= 1;
      }

      return orders.slice(0, caps.max_orders_per_batch);
    },
  };
}
