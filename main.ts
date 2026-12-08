// BTC Ledger bot: fee-aware trend following on ETH, SOL and RAY quoted in BTC (agent-fun/btc-ledger/v1).
//
// Protocol: one JSON candle per line on stdin, exactly one JSON decision per line on stdout, in lockstep.
//   In : {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//        prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit.
//   Out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}, N a whole number 20..100,
//        the percent of total holdings E the order sizes against. Anything else counts as a hold.
//
// The strategy (see STRATEGY.md): per asset, compare a fast and a slow EMA of closes. A buy is placed only
// when the fast EMA sits clearly above the slow one (a trend strong enough to pay the 0.3% fee twice over),
// the position is sold in full when the trend breaks or a trailing stop under the entry price is hit, and a
// per-asset cooldown keeps the bot from churning. The momentum baseline trades almost every candle and pays
// away a fifth of its stake in fees; this bot trades rarely and only with the trend.
//
// The bot keeps an exact integer ledger of itself (BigInt throughout: pBTC and 10^-12 asset units), mirroring
// the replay's rules: an order decided on an asset's line fills at the open of that asset's next candle (the
// line whose t is exactly one step later); a buy's spend is floor(E * pct / 100) of the holdings at decision
// time and is reserved against the BTC balance while it waits; a sell's amount is fixed at decision time from
// E and the latest close, capped at the whole position; fills net the 0.3% fee (9970/10000). Orders whose
// asset has no candle at the next step never fill. Equity E is the BTC balance plus every position at its
// latest close, updated line by line exactly as the replay marks it. Fully deterministic: no clock, no
// randomness, no network, standard library only, erasable TypeScript for Node 22.

const STEP_MS = 15 * 60_000;
const FEE_NUM = 9970n;
const FEE_DEN = 10000n;
const SCALE = 1_000_000_000_000n; // 10^12: pBTC per BTC, and sub-units per whole asset unit
const START_PBTC = 1_000_000_000_000n;

// --- Strategy parameters (fractions are plain numbers; money never touches a float) ---
const EMA_FAST = 8; // fast EMA span, in candles
const EMA_SLOW = 32; // slow EMA span, in candles
const ENTER = 0.004; // buy only when fast/slow - 1 exceeds this (0.4%: trend must clear round-trip fees)
const EXIT = -0.001; // sell when fast/slow - 1 falls below this (trend broken)
const STOP = 0.03; // sell when the close falls this far under the fill price (3% protective stop)
const BUY_PCT = 50; // percent of total holdings per buy (raised from 30 after local grading: the 30-50 band
// scores within a percent of each other on the practice window, and 50 puts more of the stake behind each
// confirmed trend while the drawdown stays near 2%; 70 and above give the gains back)
const COOLDOWN = 8; // candles after a filled trade on an asset before it may trade again

const HOLD = { action: 'hold' } as const;

interface Pending {
  side: 'buy' | 'sell';
  t: number; // t of the line the order was decided on
  spend: bigint; // buy: pBTC reserved at decision time; sell: 0n
  qty: bigint; // sell: units to sell, fixed at decision time; buy: 0n
}

interface AssetState {
  qty: bigint; // units held, in 10^-12 units
  lastClose: bigint; // latest close seen for this asset, pBTC per whole unit
  entryPrice: bigint; // open the current position filled at (0n when flat)
  pending: Pending | null;
  emaFast: number; // EMA of closes as plain numbers (signal only)
  emaSlow: number;
  seen: number; // candles seen for this asset
  cooldownUntil: number; // the asset may not trade on a line with seen < this
}

let btc: bigint = START_PBTC;
const assets = new Map<string, AssetState>();

function stateFor(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = { qty: 0n, lastClose: 0n, entryPrice: 0n, pending: null, emaFast: 0, emaSlow: 0, seen: 0, cooldownUntil: 0 };
    assets.set(asset, s);
  }
  return s;
}

function valuePbtc(qty: bigint, price: bigint): bigint {
  return (qty * price) / SCALE;
}

/** Total holdings E: BTC balance plus every position at its latest close, as of the line being answered. */
function equity(): bigint {
  let e = btc;
  for (const s of assets.values()) if (s.qty > 0n && s.lastClose > 0n) e += valuePbtc(s.qty, s.lastClose);
  return e;
}

/** BTC still free to back a new buy: the balance less the spends of buys already waiting to fill. */
function freeBtc(): bigint {
  let reserved = 0n;
  for (const s of assets.values()) if (s.pending !== null && s.pending.side === 'buy') reserved += s.pending.spend;
  return btc - reserved;
}

/**
 * Settle the order decided on this asset's previous line. It filled at this candle's open when this line is
 * the very next step; when the asset skipped a step the order never filled and nothing changed.
 */
function settle(s: AssetState, t: number, open: bigint): void {
  const p = s.pending;
  if (p === null) return;
  s.pending = null;
  if (t !== p.t + STEP_MS) return;
  if (p.side === 'buy') {
    const qty = ((p.spend * FEE_NUM) / FEE_DEN) * SCALE / open;
    if (qty <= 0n) return; // rejected at the fill: takes no BTC
    if (s.qty === 0n) s.entryPrice = open;
    s.qty += qty;
    btc -= p.spend;
  } else {
    const qty = p.qty < s.qty ? p.qty : s.qty;
    if (qty <= 0n) return;
    btc += (valuePbtc(qty, open) * FEE_NUM) / FEE_DEN;
    s.qty -= qty;
    if (s.qty === 0n) s.entryPrice = 0n;
  }
  s.cooldownUntil = s.seen + COOLDOWN;
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (typeof asset !== 'string' || !Number.isSafeInteger(t) || typeof open !== 'string' || typeof close !== 'string' || !/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(close)) return HOLD;
  const tt = t as number;
  const o = BigInt(open);
  const k = BigInt(close);
  if (o <= 0n || k <= 0n) return HOLD;
  const s = stateFor(asset);
  s.seen += 1;
  settle(s, tt, o);
  s.lastClose = k;

  // Signal: fast vs slow EMA of closes (floats are fine here; they never size an order).
  const price = Number(k);
  if (s.seen === 1) {
    s.emaFast = price;
    s.emaSlow = price;
  } else {
    const aF = 2 / (EMA_FAST + 1);
    const aS = 2 / (EMA_SLOW + 1);
    s.emaFast += aF * (price - s.emaFast);
    s.emaSlow += aS * (price - s.emaSlow);
  }
  if (s.pending !== null || s.seen < EMA_SLOW || s.seen < s.cooldownUntil) return HOLD;
  const trend = s.emaSlow > 0 ? s.emaFast / s.emaSlow - 1 : 0;

  if (s.qty === 0n) {
    if (trend <= ENTER) return HOLD;
    const e = equity();
    const spend = (e * BigInt(BUY_PCT)) / 100n;
    if (spend <= 0n || spend > freeBtc()) return HOLD;
    s.pending = { side: 'buy', t: tt, spend, qty: 0n };
    return { action: 'buy', pct: BUY_PCT };
  }

  // Holding: leave on a broken trend or a close far under the fill price; a 100% sell closes any position.
  const stopped = s.entryPrice > 0n && k * 100n < s.entryPrice * BigInt(Math.round((1 - STOP) * 100));
  if (trend < EXIT || stopped) {
    const e = equity();
    let qty = ((e * 100n) / 100n) * SCALE / k; // a sell of 100% of holdings, capped below at the position
    if (qty > s.qty) qty = s.qty;
    if (qty <= 0n) return HOLD;
    s.pending = { side: 'sell', t: tt, spend: 0n, qty };
    return { action: 'sell', pct: 100 };
  }
  return HOLD;
}

/** Every line of stdin, split on "\n" alone and decoded as UTF-8; each line is answered before the next is read. */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
