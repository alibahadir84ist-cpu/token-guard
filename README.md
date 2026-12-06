# Token Guard

A security assistant for Solana tokens. You enter a token address. The app computes an explainable 0-100 risk score from CoinGecko's onchain data and gives a plain report in English or Turkish. Built for the "Long Tail" hackathon (CoinGecko API x Superteam).

> This is a security tool, not investment advice. Data provided by [CoinGecko](https://www.coingecko.com).

## Features

- **English and Turkish reports.** Every check produces the same report in both languages, written for people new to crypto: a one-sentence verdict, the top 3 risks with their figures, and a "What should you do?" line. The full details view shows where every line comes from.
- **Explainable, deterministic score.** Every point traces back to a rule and a threshold in one config file and to the CoinGecko endpoint and field it was read from. No numbers are made up.
- **Exit liquidity, not headline liquidity.** Only the trusted side of a pool counts (SOL, USDC, USDT and liquid staking SOL), and only pools traded in the last 24 hours, so wash-traded and stale pools cannot make a token look safer.
- **Honest about missing data.** Missing data is shown as "unknown" with a confidence and a min-max range; it never makes a token look safer.
- **Mint and freeze authority from the chain.** When CoinGecko leaves them empty, they are read from the token's mint account over Solana RPC.
- **A simple web page.** Paste an address and get a "Token Facts" label: the verdict and score, then one row per finding with its mark; open a row for what it means and its source, rule and threshold. A first visit shows a recorded example (NIGHT, after its liquidity was pulled), and `?t=<address>` links straight to a check. It starts in Turkish for a browser set to Turkish and in English otherwise, and switches language without a new check.

## Screenshots

**The recorded example.** A first visit shows this check of NIGHT, made a day after its liquidity was pulled, before you check anything yourself.

![Token Guard on a desktop screen with the recorded NIGHT example: very high risk, 80 out of 100. Exit liquidity is less than $1, the top 10 wallets hold 100% of the supply, and the volume row reads $690K volume against less than $1 of liquidity.](docs/screenshots/desktop-night.png)

**A live check.** Bonk, checked through the API: low risk, with the figure and the mark of every row.

![The Token Facts label for Bonk on a desktop screen: low risk, 19 out of 100. Exit liquidity is $230,461 and the top 10 wallets hold 40.8%, both marked as risk signs; minting and freezing rights are closed.](docs/screenshots/desktop-bonk.png)

**On a phone.** The same NIGHT label at 390 px wide.

<img src="docs/screenshots/mobile-night.png" width="320" alt="The NIGHT label on a 390 px phone screen, from the example strip to the CoinGecko attribution and the disclaimer. The volume row wraps after the slash.">

**In Turkish, with a row open.** "Basma yetkisi (mint authority)" opens to what it means, the finding in a sentence, and its source: the token's mint account, read over Solana RPC.

![The Turkish page, Token Künyesi, with the NIGHT example. The minting right row is open and names its source, Solana RPC (mint account).](docs/screenshots/tr-night.png)

## Status

The risk engine, the two-layer (summary + details) English/Turkish report, the API and the web page are ready. The wallet scan and the optional LLM summary are next.

## Running

Requires Node ≥ 22.

```bash
npm install
cp .env.example .env        # put COINGECKO_API_KEY in .env; .env never enters the repo
npm run check               # lint + typecheck + test
npm run assess -- <solana-token-address>   # findings and their sources (developer view)
npm run report -- <solana-token-address>   # Turkish and English report summary
npm run report -- <solana-token-address> --details   # full report with sources, rules and thresholds
npm run report -- --from=fixtures/demo/night-after-dec06-0921-pro.json   # saved demo, without calling the API
```

Web page (two terminals):

```bash
npm run dev -w @token-guard/api   # API on http://localhost:8787; reads .env, the key stays on the server
npm run dev -w @token-guard/web   # open http://localhost:5173; /api requests go to the API
```

It also runs without a key. In that case **limited mode** kicks in, and every output says so clearly. Limited mode is slow, about 45 seconds a check, because the keyless public API allows only about 4 calls a minute per IP, so the client spaces its calls 15 seconds apart. To try limited mode while a key is in `.env`, start the API with `FORCE_LIMITED_MODE=1` (for example `FORCE_LIMITED_MODE=1 npm run dev -w @token-guard/api` in bash).

`SOLANA_RPC_URL` is optional, but recommended. Each check first reads the address's mint account over Solana RPC: a wallet or program address is turned away with a clear message, and a mint or freeze authority that CoinGecko leaves empty is read from it. Without it, such an authority stays "unknown". Provider URLs can contain a key, so this value is treated as a secret too.

## API

- `GET /api/health`: `{ "status": "ok", "limitedMode": false }`.
- `GET /api/check/<address>`: the score, band, confidence and range, and the report in English and Turkish.
- Errors: `{ "error": { "code", "message" } }` with the codes `invalid_address` (400), `not_a_token` (422: the address holds no token mint), `rate_limited` (429, `Retry-After`), `not_found` (404), `bad_request` (400) and `internal_error` (500).
- Each client IP can start `API_RATE_LIMIT_PER_MIN` checks a minute (default 10). Upstream, the server makes at most `COINGECKO_RATE_LIMIT_PER_MIN` CoinGecko calls a minute (default 400 with a key, from the config).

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
