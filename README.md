# Token Guard

A security assistant for Solana tokens. You enter a token address. The app computes an explainable 0-100 risk score from CoinGecko's onchain data and gives a plain report in English or Turkish. Built for the "Long Tail" hackathon (CoinGecko API x Superteam).

> This is a security tool, not investment advice. Data provided by [CoinGecko](https://www.coingecko.com).

## Features

- **English and Turkish reports.** Every check produces the same report in both languages, written for people new to crypto: a one-sentence verdict, the top 3 risks with their figures, and a "What should you do?" line. The full details view shows where every line comes from.
- **Explainable, deterministic score.** Every point traces back to a rule and a threshold in one config file and to the CoinGecko endpoint and field it was read from. No numbers are made up.
- **Exit liquidity, not headline liquidity.** Only the trusted side of a pool counts (SOL, USDC, USDT and liquid staking SOL), and only pools traded in the last 24 hours, so wash-traded and stale pools cannot make a token look safer.
- **Honest about missing data.** Missing data is shown as "unknown" with a confidence and a min-max range; it never makes a token look safer.
- **Mint and freeze authority from the chain.** When CoinGecko leaves them empty, they are read from the token's mint account over Solana RPC.

## Status

The risk engine and the two-layer (summary + details) English/Turkish report generator are ready. The API route, the web UI and the wallet scan are next.

## Running

Requires Node ≥ 22.

```bash
npm install
cp .env.example .env        # put COINGECKO_API_KEY in .env; .env never enters the repo
npm run check               # lint + typecheck + test
npm run assess -- <solana-token-address>   # findings and their sources (developer view)
npm run report -- <solana-token-address>   # Turkish and English report summary
npm run report -- <solana-token-address> --details   # full report with sources, rules and thresholds
npm run report -- --from=fixtures/demo/night-after-1333-pro.json   # saved demo, without calling the API
```

It also runs without a key. In that case **limited mode** kicks in, and every output says so clearly.

`SOLANA_RPC_URL` is optional. If CoinGecko leaves a token's mint or freeze authority empty, the value is read from the token's mint account (Solana RPC). If it is not set, that value stays "unknown". Provider URLs can contain a key, so this value is treated as a secret too.

## Report

The report has two layers:
- **Summary:** a one-sentence verdict, the top 3 risks in plain words, a "What should you do?" line, the data attribution and the disclaimer.
- **Details:** the source (endpoint and field), rule and threshold of every finding; what confidence and the range mean; the sell-pressure details.

## Risk score

- The score is rule-based and deterministic. Every weight, threshold and floor score is in one file: [packages/core/src/risk/config.ts](packages/core/src/risk/config.ts).
- Every finding shows which endpoint and which field it came from: [docs/endpoints.md](docs/endpoints.md).
- If data is missing, the result is "unknown". Missing data never makes a token look safer.
- **Exit liquidity:** the most money you could take out of the pools by selling the token. It is the total dollar value of the trusted tokens (SOL, USDC, USDT, JitoSOL, bSOL, mSOL, JupSOL) sitting opposite this token in its pools traded in the last 24 hours; the token's own side of the reserves is not counted.

## Removed signals

- **Locked liquidity:** The field is updated once a day and was always 0 in the Solana CLMM pools of the tested tokens, so it did not tell tokens apart reliably and made healthy tokens look risky.
- **Honeypot:** It came back empty for all 5 tested Solana tokens, so it takes part in neither the score nor the uncertainty range.
