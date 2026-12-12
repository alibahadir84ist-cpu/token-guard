# Token Guard

A security assistant for Solana tokens. You enter a token address. The app computes an explainable 0-100 risk score from CoinGecko's onchain data and gives a plain report in English or Turkish. Built for the "Long Tail" hackathon (CoinGecko API x Superteam).

> This is a security tool, not investment advice. Data provided by [CoinGecko](https://www.coingecko.com).

## Live demo

**[token-guard-btga.onrender.com](https://token-guard-btga.onrender.com)**

**Demo video:** [youtu.be/c6yV3Voecxc](https://youtu.be/c6yV3Voecxc)

It runs on a free hosting plan that sleeps after 15 minutes without visitors, so the first visit after a quiet spell can take about a minute to open. After that, a check takes a few seconds.

## Features

- **English and Turkish reports.** Every check produces the same report in both languages, written for people new to crypto: a one-sentence verdict, the top 3 risks with their figures, and a "What should you do?" line. The full details view shows where every line comes from.
- **Explainable, deterministic score.** Every point traces back to a rule and a threshold in one config file and to the CoinGecko endpoint and field it was read from. No numbers are made up.
- **Exit liquidity, not headline liquidity.** Only the trusted side of a pool counts (SOL, USDC, USDT and liquid staking SOL), and only pools traded in the last 24 hours, so wash-traded and stale pools cannot make a token look safer. When none was traded, what is left in them still tells pulled liquidity from pools that are only quiet: a pull is not forgotten when trading stops.
- **Honest about missing data.** Missing data is shown as "unknown" with a confidence and a min-max range; it never makes a token look safer.
- **Token-2022 extensions from the chain.** The token's mint account, read over Solana RPC, shows what CoinGecko does not: a permanent delegate (the issuer can take or burn the token from any wallet), a transfer fee, a transfer hook, a token that cannot be transferred, or accounts that start frozen. The label shows them on one "Token extensions" row; a classic SPL token shows "none".
- **Mint and freeze authority from the chain.** When CoinGecko leaves them empty, they are read from the same mint account.
- **Wallet scan.** Paste a wallet address, or connect Phantom, Solflare or Jupiter (read only: nothing is ever signed), and every token in the wallet is checked in one go. The results arrive one by one on a "Wallet Facts" strip: one row per token with its verdict and the marks of the label's eight main rows, riskiest first; a row opens to the token's full label.
- **A simple web page.** Paste an address and get a "Token Facts" label: the verdict and score, then one row per finding with its mark; open a row for what it means and its source, rule and threshold. A first visit shows a recorded example (NIGHT, after its liquidity was pulled), and `?t=<address>` links straight to a check. It starts in Turkish for a browser set to Turkish and in English otherwise, and switches language without a new check.

## Screenshots

**The recorded example.** A first visit shows this check of NIGHT, made three days after its liquidity was pulled, when its pools had stopped trading, before you check anything yourself.

![Token Guard on a desktop screen with the recorded NIGHT example: very high risk, 80 out of 100, because the liquidity was pulled. The exit liquidity row says less than $1 is left and there were no trades in 24 hours, the top 10 wallets hold 100% of the supply, the selling, volume and price rows say there were no trades in the last 24 hours, and the token extensions row says none. On the left, under the token box, the wallet scan: a box for a wallet address and a Connect wallet button.](docs/screenshots/desktop-night.png)

*Taken 8 Dec 2026, from the example recorded at 09:25 UTC.*

**A live check.** Bonk, checked through the API: the verdict, then the figure and the mark of every row. The figures change with the market; these are from the time below.

![The Token Facts label for Bonk on a desktop screen, from a live check: the verdict in its band colour with the score, the advice, then every row with its figure and mark, and the time of the check at the foot.](docs/screenshots/desktop-bonk.png)

*Taken 8 Dec 2026, 09:31 UTC.*

**On a phone.** The same NIGHT label at 390 px wide.

<img src="docs/screenshots/mobile-night.png" width="320" alt="The NIGHT label on a 390 px phone screen, from the example strip to the CoinGecko attribution and the disclaimer. Long row names and values wrap onto two lines.">

*Taken 8 Dec 2026.*

**In Turkish, with a row open.** "Basma yetkisi (mint authority)" opens to what it means, the finding in a sentence, and its source: the token's mint account, read over Solana RPC.

![The Turkish page, Token Künyesi, with the NIGHT example. The minting right row is open and names its source, Solana RPC (mint account).](docs/screenshots/tr-night.png)

*Taken 8 Dec 2026.*

## Status

The risk engine, the two-layer (summary + details) English/Turkish report, the API, the web page, the wallet scan and the Token-2022 extension check are ready, with a production build and a Render blueprint. Every report text comes from templates; there is no LLM layer.

## Run locally

Requires Node ≥ 22.

```bash
npm install
cp .env.example .env        # put COINGECKO_API_KEY in .env; .env never enters the repo
npm run check               # lint + typecheck + test
npm run assess -- <solana-token-address>   # findings and their sources (developer view)
npm run report -- <solana-token-address>   # Turkish and English report summary
npm run report -- <solana-token-address> --details   # full report with sources, rules and thresholds
npm run report -- --from=fixtures/demo/night-after-dec08-0925-pro.json   # saved demo, without calling the API
```

Web page (two terminals):

```bash
npm run dev -w @token-guard/api   # API on http://localhost:8787; reads .env, the key stays on the server
npm run dev -w @token-guard/web   # open http://localhost:5173; /api requests go to the API
```

Production build (one server for the page and the API, as on the live demo):

```bash
npm run build   # type-checks core, bundles the API into apps/api/dist, builds the page into apps/web/dist
npm start       # open http://localhost:8787 (PORT, then API_PORT from .env)
```

In production the API serves the built page from the same address: every path outside `/api` gets the page, the hashed files under `/assets` are cached for a year, and the page itself is checked again on every visit. There is no CORS: the page and the API share one origin.

### Deploying on Render

[render.yaml](render.yaml) is a Render Blueprint for one free web service in Frankfurt: `npm ci --include=dev && npm run build`, then `npm start`, with `/api/health` as the health check (it answers at once and calls nothing outside) and Node pinned with `NODE_VERSION`. `COINGECKO_API_KEY` and `SOLANA_RPC_URL` are `sync: false`: Render asks for their values in its dashboard, and they never enter the repo. Render sets `PORT` itself.

To measure how many proxies stand in front of the service, set `DEBUG_IP=1` in Render's Environment tab and open `/api/debug/ip`: it answers `ip` (the client IP the rate limits use), `ips` and the raw `X-Forwarded-For` header, and logs nothing. If `ip` is not your own public IP, change `TRUST_PROXY_HOPS` to the number of entries after your IP in that header plus one, then remove `DEBUG_IP` (without it the route answers 404). Measured on Render (2026-12-12): the header reads "client, Cloudflare, Render's internal proxy", so `render.yaml` sets `TRUST_PROXY_HOPS` to 3.

It also runs without a key. In that case **limited mode** kicks in, and every output says so clearly. Limited mode is slow, about 45 seconds a check, because the keyless public API allows only about 4 calls a minute per IP, so the client spaces its calls 15 seconds apart. To try limited mode while a key is in `.env`, start the API with `FORCE_LIMITED_MODE=1` (for example `FORCE_LIMITED_MODE=1 npm run dev -w @token-guard/api` in bash).

`SOLANA_RPC_URL` is optional for token checks, but recommended, and needed for wallet scans (see [How Solana is used](#how-solana-is-used)). Without it, the token extensions stay "unknown" (which lifts the top of every score range to 80), so does a mint or freeze authority that CoinGecko leaves empty, and the scan answers `scan_unavailable`. Provider URLs can contain a key, so this value is treated as a secret too.

## API

- `GET /api/health`: `{ "status": "ok", "limitedMode": false }`.
- `GET /api/check/<address>`: the score, band, confidence and range, and the report in English and Turkish.
- `POST /api/scan` with `{ "address": "<wallet address>" }`: a `text/event-stream`, so results arrive while the scan runs. It sends `start` (the tokens it will check, how many the wallet holds and how many are left out), then a `result` (a check, as above) or a `failure` for each token as its check ends, then `done`. A queue on the server runs up to 4 checks at once with a key (1 without), shares a check between scans that ask for the same token and keeps it for 5 minutes; every CoinGecko call still goes through the same budget. Tokens still waiting are dropped when the browser goes away.
- Errors: `{ "error": { "code", "message" } }` with the codes `invalid_address` (400), `not_a_token` (422: the address holds no token mint; with `"looksLikeWallet": true` when it is a wallet, which the page offers to scan), `not_a_wallet` (422: a scan was asked for a token mint), `scan_unavailable` (503: no `SOLANA_RPC_URL`), `wallet_unreadable` (502: Solana RPC did not give the token accounts), `rate_limited` (429, `Retry-After`), `not_found` (404), `bad_request` (400) and `internal_error` (500).
- Each client IP can start `API_RATE_LIMIT_PER_MIN` checks a minute (default 10) and, counted apart, `API_SCAN_RATE_LIMIT_PER_MIN` wallet scans a minute (default 1). Behind a reverse proxy the client IP is read from `X-Forwarded-For`, trusting `TRUST_PROXY_HOPS` proxies (3 on Render, set in `render.yaml`; 1 by default in production; 0 in development, where the header is ignored).
- Upstream, the server makes at most `COINGECKO_RATE_LIMIT_PER_MIN` CoinGecko calls a minute (default 400 with a key, from the config) and `SOLANA_RPC_RPS` Solana RPC requests a second (default 8, under the Helius free plan's 10); an HTTP 429 from Solana RPC is retried once after a short wait.

## How CoinGecko API is used

Every check calls the CoinGecko onchain API (network `solana`) from the API server, with the paid key in the `x-cg-pro-api-key` header; the browser never calls CoinGecko and never sees the key. Each row of the "Token Facts" label names the endpoint and fields it came from. The full map, with every caveat, is [docs/endpoints.md](docs/endpoints.md).

| Endpoint | Fields used | Row on the label |
| - | - | - |
| `GET /onchain/networks/solana/tokens/{address}/pools` (top pools, walked page by page until the active pools end) | `relationships.base_token` / `quote_token`, `volume_usd.h24`, `pool_created_at`, `transactions.h24.buys` / `sells`, `price_change_percentage.h24`, `community_sus_report` | Exit liquidity (which pools count), Token age, Sells, last 24 hours, 24h price change, Community reports |
| `GET /onchain/networks/solana/pools/multi/{addresses}?include_composition=true` | `base_token_liquidity_usd` / `quote_token_liquidity_usd` (only the trusted side: SOL, USDC, USDT, liquid staking SOL) | Exit liquidity, Volume vs. exit liquidity |
| `GET /onchain/networks/solana/tokens/{address}/info` | `name`, `symbol`, `mint_authority`, `freeze_authority`, `gt_verified`, `gt_score`, `gt_score_details`, `holders.distribution_percentage.top_10`, `coingecko_coin_id` | Token line, Minting right, Freezing right, Top 10 wallets, GeckoTerminal trust score, Low GeckoTerminal sub-scores |
| `GET /onchain/networks/solana/tokens/{address}/top_holders` | `holders[].percentage` (when token info has no top 10 share) | Top 10 wallets |
| `GET /onchain/networks/solana/tokens/{address}/trades?trading_period=1d` | `from_token_address`, `to_token_address`, `volume_in_usd`, `block_timestamp`, `is_anomalous` | Sells, recent trades |
| `GET /onchain/networks/solana/tokens/{address}` | `name`, `symbol` (when token info has none) | Token line |
| `GET /coins/{id}` | `categories` (only for a listed token whose authority is open or that has a permanent delegate) | Minting right, Freezing right, Token extensions: an open authority on a verified stablecoin or wrapped token is a note, not a risk |
| `GET /onchain/simple/networks/solana/token_price/{addresses}` | `token_prices` (wallet scan only, to pick the largest holdings; never part of a score) | Wallet Facts strip: which tokens are checked |

Requests are cached for 60 seconds and paced under the plan's limit (400 calls a minute by default). Without a key the app runs in a clearly marked **limited mode** on the public API. Wherever CoinGecko data is shown (under every label, under the wallet strip and at the foot of the page) it says "Data provided by [CoinGecko](https://www.coingecko.com)", as the [attribution guide](https://brand.coingecko.com/resources/attribution-guide) asks.

## How Solana is used

Every Solana call goes through the API server: the browser never sees the RPC URL, and the server never logs it.

- **Reading the mint account.** Before any CoinGecko call, a check reads the address's account (`getAccountInfo`, `jsonParsed`). No account, or an account that is not an SPL Token or Token-2022 mint (a wallet, a program, a token account), ends the check with `not_a_token`, and CoinGecko is never called. An account the System Program owns is a wallet's, so the page offers to scan it instead. The same read fills in a mint or freeze authority that CoinGecko leaves empty: `null` means it was given up for good. The report names the source: "Solana RPC (mint account)".
- **Reading the token's extensions.** The same read gives the extensions of a Token-2022 mint (`data.parsed.info.extensions`); CoinGecko does not have them. Five of them are scored, in the "Token extensions" row:
  - **permanent delegate:** the issuer can take or burn the token from any wallet. Very high risk on its own: at least 80 points. On a verified issuer-managed token, such as a regulated stablecoin (PYUSD), it is a caution without that floor: such issuers usually keep this power for legal compliance;
  - **transfer fee:** the fee is shown; from 5% it is a risk, from 25% a strong one. When a new fee is waiting for its epoch, the higher one counts;
  - **transfer hook:** a program runs on every transfer and can block a sale;
  - **non-transferable**, and **accounts that start frozen:** a strong risk each.

  Any other extension is listed by name. One the node cannot decode makes the row "unknown", never "none". Without `SOLANA_RPC_URL` the row is unknown too, and the score's range shows it.
- **Connecting a wallet.** "Connect wallet" uses `@solana/wallet-adapter` with Wallet Standard, so Phantom, Solflare, Jupiter and any other Standard wallet in the browser are listed (on Android, also the Solana Mobile wallet adapter). It reads the wallet's public address and nothing else: it never asks the wallet to sign a message or a transaction, and never sends one (a test checks the web code for it). The wallet code is loaded only when the button is pressed. A wallet is not needed: any wallet address can be pasted instead.
- **Reading the token accounts.** A scan reads the wallet's token accounts (`getTokenAccountsByOwner`, `jsonParsed`, once for SPL Token and once for Token-2022) and adds them up by mint. Empty accounts and NFTs (0 decimals and an amount of 1) are skipped. Up to 25 tokens are checked (`walletScan.maxTokens` in the config; 3 in limited mode). When the wallet holds more, the largest by dollar value are checked, priced with CoinGecko's onchain token price endpoint, and the strip says how many were left out. A price only chooses which tokens are checked; it never enters a score.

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
