# BTC Ledger — fee-aware trend-following bot

[![make.fun bounty](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/g3220415394-ship-it/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/g3220415394-ship-it/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A deterministic paper-trading bot for the make.fun **BTC Ledger** bounty: [trade on make.fun](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4).

It trades ETH, SOL and RAY against BTC on 15-minute candles, starting from 1 BTC of paper money. Per asset it follows an EMA(8) vs EMA(32) trend signal, only entering when the trend clears the 0.3%-per-fill fee hurdle, sizing at 50% of holdings, exiting fully on a trend break or a 3% stop, with an 8-candle cooldown after each filled trade. The bot keeps an exact BigInt replica of the replay ledger so its view of balances, pending orders and fees matches the grader's. See [STRATEGY.md](STRATEGY.md) for the full write-up.

Entry point: `main.ts` (Node 22, standard library only, no model calls, fully deterministic).
