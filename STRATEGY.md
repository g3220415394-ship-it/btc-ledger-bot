# Strategy

The bot trades ETH, SOL and RAY against BTC on 15-minute candles, starting from 1 BTC of paper money.
The score is the final BTC multiplied by one minus the worst drawdown, so the bot's first job is to not
give BTC back; its second is to catch the trends that are worth their fees.

## How it decides

Each asset is handled on its own, from its own candle lines only:

- It tracks a fast EMA (8 candles) and a slow EMA (32 candles) of the asset's closes.
- **Buy** 50% of total holdings when the fast EMA rises more than 0.4% above the slow EMA and the asset is
  not held. The 0.4% bar exists because every round trip pays 0.3% on both sides plus the move to the next
  candle's open: a weaker "trend" is mostly fee. (Sizing was tuned on the practice window: 30–50% all score
  within about a percent of each other, 50% puts more behind each confirmed trend, and 70%+ gives the
  gains back to drawdown.)
- **Sell** the whole position (100%) when the fast EMA falls below the slow EMA (trend broken), or when a
  close falls 3% under the price the position filled at (protective stop), whichever comes first.
- After any filled trade on an asset, that asset sits out 8 candles before it may trade again, so a choppy
  sideways market cannot churn the stake into fees.

## How it keeps its books

The bot mirrors the replay's ledger in exact integers (BigInt; floats are used only for the EMA signal,
never to size an order): the BTC balance, each position's quantity and fill price, and any order still
waiting to fill. An order decided on a candle fills at the next candle's open of the same asset; a buy's
spend is fixed at decision time as a percent of total holdings and reserved against the balance while it
waits; a sell's amount is fixed at decision time and capped at the position actually held. Total holdings
are the BTC balance plus every position at its latest close, exactly as the replay marks them.

The bot is fully deterministic — no clock, no randomness, no network — so its two graded runs agree line
for line.
