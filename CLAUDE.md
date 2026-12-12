# Token Guard

"Long Tail" hackathon project (CoinGecko API x Superteam, Solana). Deadline: **15 December 2026**.

Token Guard is a security assistant for Solana tokens. The user enters a Solana token address. The app pulls on-chain data from the CoinGecko API, computes an explainable risk score from 0 to 100 and gives a plain report in Turkish or English. The target user is someone new to crypto who asks "is this safe?" before buying a token.

## Language

- **Everything in the repo is in English:** README.md, CLAUDE.md, docs/, code, comments, tests, commit messages, error messages and logs. Tests contain Turkish only where they check Turkish product text.
- The report text the product shows to users stays in **Turkish and English** ([packages/core/src/report/glossary.ts](packages/core/src/report/glossary.ts)). The web UI starts in the reader's saved choice, otherwise in Turkish when the browser's language starts with `tr` and in **English** for any other; the reader's choice is remembered (localStorage).
- **Talk to the user in Turkish** in the chat.

## Parts (no Telegram bot)

1. **packages/core**: CoinGecko client, risk engine and report generator. The API server uses this package.
2. **apps/api**: A small Express server (`GET /api/health`, `GET /api/check/:address`). The web page sends the address here, and the server calls core. The CoinGecko key and the Solana RPC URL live **only here**.
3. **apps/web**: A simple web page with Vite + React. It has an address box, example chips, a "Token Facts" label ("Token Künyesi") and a TR/EN switch. A wallet can be scanned too: by pasting its address, or by connecting it (`@solana/wallet-adapter`, Wallet Standard; Phantom, Solflare, Jupiter; read only), and every token in it is checked in one go on a "Wallet Facts" strip ("Cüzdan Künyesi"). The web page **never** goes to CoinGecko directly; it imports only `@token-guard/core/browser`.

## Folder structure

```
token-guard/
├─ CLAUDE.md
├─ README.md
├─ docs/endpoints.md            # signal → endpoint → field map (source of truth for data)
├─ docs/screenshots/            # the web page at 1280 px and 390 px, used in the README
├─ package.json                 # npm workspaces: packages/*, apps/*
├─ tsconfig.base.json           # shared strict TS settings
├─ eslint.config.js             # ESLint 10 flat config (+ react-hooks for apps/web)
├─ vitest.config.ts             # Vitest 5 projects: packages/*, apps/*
├─ .env.example                 # fake placeholder values only
├─ render.yaml                  # Render Blueprint: one free web service (build, start, health check, Node pin; keys "sync: false")
├─ fixtures/demo/               # saved `assess --json` runs for demos and tests (NIGHT before/after the pull)
├─ packages/core/
│  ├─ src/coingecko/            # client (cache, rate limit, onchain + core roots), endpoints, snapshot (pool scan), numbers, raw types
│  ├─ src/risk/config.ts        # THE single file for rule weights, thresholds, floors, bands and the pool scan budget
│  ├─ src/risk/facts.ts         # raw sections -> normalized facts (exit liquidity, pool activity, perspective, trade flow, issuer)
│  ├─ src/risk/rules.ts         # one deterministic rule per config entry -> Finding (sources, threshold, notes)
│  ├─ src/risk/score.ts         # findings -> score, band, confidence, min-max range, floors
│  ├─ src/risk/engine.ts        # assessToken(snapshot) -> RiskAssessment
│  ├─ src/solana/address.ts     # base58 address validation
│  ├─ src/solana/rpc.ts         # Solana JSON-RPC: mint account (getAccountInfo): is it a token (or a wallet), its Token-2022 extensions, the authorities CoinGecko leaves empty;
│  │                            #   a wallet's token accounts (getTokenAccountsByOwner, SPL Token + Token-2022) -> walletHoldings()
│  ├─ src/wallet/scan.ts        # planWalletScan(client, rpc, wallet): holdings -> at most walletScan.maxTokens, the largest by dollar value
│  ├─ src/env.ts                # loads <repo root>/.env, builds the client
│  ├─ src/attribution.ts        # "Data provided by CoinGecko" + link
│  ├─ src/report/glossary.ts    # ALL user-facing TR/EN report wording (bands, rules, unknown reasons, lines)
│  ├─ src/report/format.ts      # Intl number/time formats per language; lower bounds rounded down
│  ├─ src/report/report.ts      # buildReport(assessment, lang) -> TokenReport { token, summary, details }; each item's label row (ReportItem.fact); renderReportText()
│  ├─ src/report/token-check.ts # toTokenCheck(assessment) -> TokenCheck: headline figures + the report in TR and EN (the API's answer)
│  ├─ src/check.ts              # checkToken(client, address, { solanaRpc }): mint account first (NotATokenError), snapshot -> assessment -> TokenCheck
│  ├─ src/api-contract.ts       # JSON shapes shared by apps/api and apps/web (error codes, health, scan events)
│  ├─ src/browser.ts            # Node-free entry `@token-guard/core/browser` for apps/web: no env.ts, no API clients
│  ├─ scripts/fetch-raw.ts      # prints raw CoinGecko data for one token
│  ├─ scripts/assess.ts         # runs the risk engine on tokens, prints findings + comparison table
│  ├─ scripts/report.ts         # prints TR/EN reports, live or from saved `assess --json` output
│  └─ test/                     # test/risk/pitfalls.test.ts = one block per known data pitfall; test/report/, test/solana/, test/wallet/
├─ apps/api/                    # Express: src/app.ts (routes, tokenChecker, the web build in production), rate-limit.ts, settings.ts, errors.ts, server.ts,
│                               #   check-queue.ts (shared check queue and cache), scan.ts (POST /api/scan event stream);
│                               #   vite.server.config.ts (the production bundle dist/server.js, core inlined); test/ (production.test.ts: serving, proxy, CORS, health)
└─ apps/web/                    # Vite + React: src/App.tsx (page, states, ?t= links), FactsLabel.tsx (the label), LabelStates.tsx (loading frame, notices),
                                #   RiskMark.tsx, facts.ts (row order, marks, UTC time), share.ts (?t=, short address), example.ts (recorded NIGHT),
                                #   api.ts, i18n.ts (page wording EN/TR), styles.css, LabelStrip.tsx (the wallet strip),
                                #   WalletConnect.tsx (wallet adapter, loaded on demand), scan.ts (stream reader, scan state, strip order); test/
```

## Commands (from the repo root)

| Command | What it does |
| - | - |
| `npm test` | All workspace tests (Vitest) |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` in every workspace |
| `npm run check` | lint, typecheck and test, in that order |
| `npm run fetch:raw -- <address> [--json]` | Prints a token's raw CoinGecko data |
| `npm run assess -- <address...> [--json] [--max-pages=N]` | Runs the risk engine: findings, sources, thresholds, comparison table |
| `npm run report -- <address...> [--lang=tr] [--details]` | Prints the summary of the Turkish and English reports; `--details` prints the full report (`--lang` for one language) |
| `npm run report -- --from=<file.json>` | Prints the report from a saved `assess --json` output without calling the API (e.g. `fixtures/demo/`) |
| `npm run dev -w @token-guard/api` | Starts the API on port 8787 and restarts it on changes (`npm run start:dev -w @token-guard/api` without watching) |
| `npm run dev -w @token-guard/web` | Starts the web app on http://localhost:5173 (proxies `/api` requests to 8787) |
| `npm run build -w @token-guard/web` | Builds the web app into `apps/web/dist/` (ignored by git) |
| `npm run build` | Production build: type-checks core, bundles the API into `apps/api/dist/server.js`, builds the web app (both ignored by git) |
| `npm start` | Starts the production server: the web page and the API from one address, on `PORT` (else `API_PORT`, else 8787) |

## Rules (mandatory)

### Risk score
- The score is fully **rule-based and deterministic**. Each rule's weight and threshold sit in **a single config file**.
- In the report, every item shows which data (endpoint + field) and which rule it came from. **No number is made up.**
- If data is missing, the report says "**unknown**" and the score shows it as uncertainty. **Never guess.** In core every section comes back as a `SectionResult` (`ok` or `unavailable` + reason); this structure must be kept.
- Score = weighted average of the rules that have data. A confidence (the share of the weight that has data) and a min-max range come with it. Unknown rules raise the top of the range; missing data **never makes a token look safer**.
- Rule code holds no tuning numbers. Weights, thresholds and floor scores all live in `packages/core/src/risk/config.ts`.
- **Extra signals** (community reports, GT score details) are marked `extra: true` in the config. Their weights cannot exceed `maxExtraWeight`, and each has a test. The locked liquidity and honeypot signals were removed; the reasons are in the "Removed signals" section of [docs/endpoints.md](docs/endpoints.md).
- **Liquidity = exit liquidity.**
  - Counted pools: only those whose counterpart is on the trusted quote list in the config. The list is `exitLiquidity.trustedQuoteTokens` (SOL, USDC, USDT, JitoSOL, bSOL, mSOL, JupSOL), matched by mint address.
  - Active pools only: a pool counts only if its 24h volume is above `poolScan.inactiveMaxVolumeUsd` (0). An inactive pool's reserve can be stale or one-sided, so it is left out (`INACTIVE_POOLS_NOT_COUNTED`). A pool whose volume cannot be read is not counted either, does not stop the scan, and makes exit liquidity a lower bound.
  - Counted side: only the counterpart's side (pools/multi `include_composition=true`). The token's own side and `reserve_in_usd` are not counted.
  - Reference pool: the active pool with the highest exit liquidity.
  - Every mint added to the list is checked both ways: token info (symbol, coin id, `gt_verified`) and `platforms.solana` in `/coins/{id}`.
- **Pool scan** (`poolScan`): pages are walked until the list ends, until the first page that lists an inactive pool (the endpoint lists active pools first; measured, [docs/endpoints.md](docs/endpoints.md) Note 9), or until `poolScan.maxPages` (pro 20, keyless 3). Exit liquidity is exact once the active pools end and a lower bound ("at least") when the page budget runs out first.
- **Exit liquidity floors** (`exitLiquidity.exitFloors`; 80 is for pulled liquidity alone):
  - Below $1,000: at least 80 points (`LIQUIDITY_PULLED`, "liquidity pulled", "very high risk").
  - Below $10,000: at least 50 points.
  - An exit that is missing rather than pulled gets its own floor (`exitLiquidity.missingExitFloors`, 60 points each, the "high risk" band):
    - no pool at all: `NO_POOLS` ("no trading pools found on known DEXes"). The token pools endpoint gave an empty list, or answered 404 for an address known to be a token (token info has it, or Solana RPC read its mint account). Without that proof a 404 stays unknown, because the address may be a wallet;
    - no trusted-pair pool: `NO_TRUSTED_EXIT`;
    - trusted-pair pools exist but none is active: `NO_ACTIVE_EXIT` ("no trades in the last 24 hours").
  - **Pulled, then idle** (the user's decision, 2026-12-08; [docs/endpoints.md](docs/endpoints.md) Note 14): when no trusted-pair pool is active, pools/multi is asked for the idle ones too, only for what is left on their trusted side (`idleExitLiquidityUsd`, a detail line). Below $1,000 in all it is `LIQUIDITY_PULLED` (80), ahead of `NO_ACTIVE_EXIT`: a pull is not forgotten when trading stops. Real liquidity left, or a total that is not known (scan short of the list's end, a composition missing), keeps `NO_ACTIVE_EXIT` (60); an unknown total also lifts the top of the range to 80 (`Finding.possibleFloor`, which never changes the score), unless what could be read already reaches $1,000. The exit liquidity value and the reference pool still come from active pools only.
- **Sell pressure:** If the window of the recent trades is shorter than 1 hour (`sellPressureTrades.shortWindow`), the main source is the 24h counts of the pools. Recent trades only support (weight 1). The window length is always shown in the report.
- **No trades in the last 24 hours** is a known value, never "unknown" (the user's decision, 2026-12-08): when trusted-pair pools exist and no pool at all was traded (every active pool scanned, every scanned pool with a readable 24h volume of zero; an unreadable volume or an untrusted pool that still trades keeps the rules as they were), `sellPressurePools`, `volumeToLiquidity` and `priceChange24h` say "No trades in the last 24 hours" / "Son 24 saatte işlem yok" at level 0 (`measured.noTrades24h`), and so does `sellPressureTrades` on an empty answer for `trading_period=1d`. They keep their weight: the share of the check is not lowered.
- **Age floor:** A token younger than 1 day gets at least 50 points, a token younger than 7 days at least 30 points (`poolAge.ageFloors`). Reason code `VERY_NEW_TOKEN` ("very new token"). Every floor is reported with a reason code (`floorsApplied[].reason`).
- **Row marks on the label** (`facts.severeLevel`, 0.75; they never change a score): a risk is a strong sign (✕) when it triggers a floor or its level reaches `severeLevel`, otherwise a risk sign (!); unknown is ?, a note is i, and no risk found is a dash, never ✓.
- **Is it a token?** With `SOLANA_RPC_URL` set, `checkToken` reads the mint account before any CoinGecko call. No account, or an account that is not an SPL Token or Token-2022 mint (a wallet, a program, a token account), throws `NotATokenError` and nothing is checked. Any other RPC failure (rate limit, network) leaves the question open and the check goes on. The account read is passed to the snapshot, so it is read once per check.
- **Mint and freeze authority:** CoinGecko's `"yes"` / `"no"` answer is used first. If CoinGecko leaves the field empty and `SOLANA_RPC_URL` is set, the value comes from the mint account (`getAccountInfo`, jsonParsed; SPL Token and Token-2022), which every check reads. `null` means the authority was removed (closed). The source is written in the report as "Solana RPC (mint account)" (note code `AUTHORITY_FROM_RPC`). If neither source has it, the report says "unknown"; it is never taken as closed.
- **Token-2022 extensions** (`tokenExtensions`, weight 12; [docs/endpoints.md](docs/endpoints.md) Note 13): only the mint account shows them (`data.parsed.info.extensions`), so every check reads it when `SOLANA_RPC_URL` is set. The level is the highest of:
  - `permanentDelegate` set: 1, and a floor of at least 80 (`PERMANENT_DELEGATE`, "The issuer can take or burn this token from any wallet." / "Çıkaran kişi bu token'ı herhangi bir cüzdandan alabilir ya da yakabilir."). On a verified issuer-controlled token (the authorities' test: issuer category + `gt_verified`, no meme category) it is `issuerControlledLevel` 0.5 (!) with no floor, and the user's sentence "The issuer can take or burn this token from any wallet. Regulated tokens usually keep this power for legal compliance." / "İhraççı bu token'ı herhangi bir cüzdandan alabilir ya da yakabilir. Düzenlemeye tabi token'larda genelde yasal uyum için tutulur." (PYUSD: 20, low). Coin data is fetched for a delegate even with both authorities closed; a failed issuer check keeps ✕ and 80. The delegate sentence is not repeated under its floor note;
  - `transferFeeConfig`: the fee is always shown (to the hundredth); at least 5%: 0.5 (!), at least 25%: 1 (✕). The higher of the older and newer settings counts; the fee cap is not used;
  - `transferHook` with a program: 0.5 (!). A hook with no program is none (PYUSD);
  - `nonTransferable`, and `defaultAccountState` = `frozen`: 1 (✕) each.

  Other extensions are listed by name and not scored. A classic SPL Token mint shows "none". An entry the node could not decode (`unparseableExtension`) or a malformed one makes the rule "unknown" (`unreadable`) when nothing else is found; without the mint account the rule is unknown and the top of the range rises to 80. The label shows the rule as one row, "Token extensions" / "Token uzantıları" (term "Token-2022"), the last of its eight main rows; it opens to the extensions found.

### Wallet scan (`walletScan` in `config.ts`)
- **Two ways in:** a pasted wallet address (no wallet needed: the jury may have none), or "Connect wallet".
  - `WalletConnect.tsx` is loaded with `lazy()` only after the button is pressed. `WalletProvider` with Wallet Standard, `autoConnect={false}`; text-only buttons for the wallets that are `Installed` or `Loadable`.
  - **Read only:** it takes the `publicKey` and nothing else, and never calls a `sign*` method or `sendTransaction` (`apps/web/test/read-only.test.ts`).
- **A wallet pasted in the token box:** the mint account read finds an account the System Program owns, so `NotATokenError` has kind `wallet` and the API adds `looksLikeWallet: true` to `not_a_token`. The notice then offers "This looks like a wallet. Scan it instead?". The other way round, `not_a_wallet` offers "This is a token. Check it instead?".
- **Reading the wallet:** `getTokenAccountsByOwner` once per token program, summed by mint with BigInt. Zero balances and NFTs (0 decimals, a raw amount of 1) are skipped. An account entry that cannot be read fails the whole read (`wallet_unreadable`): a wallet is never shown with tokens silently missing. An address with no account at all is scanned (a wallet without SOL can hold tokens); a token mint is refused (`not_a_wallet`).
- **Which tokens:** at most `walletScan.maxTokens` (pro 25, keyless 3: the public API takes 4 calls a minute). When the wallet holds more, the token price endpoint (batches of `priceBatchSize`, the documented 100 / 30) ranks the holdings by dollar value, unpriced ones last; with no price at all the first ones are taken (`selection: unranked`). The strip says how many were left out. A price never enters a check or a score.
- **Server:** `POST /api/scan` answers a `text/event-stream`: `start`, then a `result` or a `failure` per token as its check ends, then `done`, with a heartbeat comment every 15 s.
  - `CheckQueue` runs `concurrentChecks` checks at once (pro 4, keyless 1), shares a check between scans, keeps a finished one for `checkCacheTtlSeconds` (300) and never keeps a failed one. Checks still waiting are dropped when the client goes away (`res` close).
  - Each client IP may start `API_SCAN_RATE_LIMIT_PER_MIN` scans a minute (default `walletScan.scansPerMinute`, 1), counted apart from token checks. The address is validated and the Solana RPC checked for before the limit counts a scan.
  - One log line per scan, with the wallet shortened ("3sNB…ypn6"); never a full wallet address. A token check refused with `not_a_token` logs its address short too: it may be a wallet (one that never held SOL has no account at all).
- **The strip** (`LabelStrip.tsx`, a real `<table>`): one row per token with its name and short mint (the row's disclosure button), the verdict (band colour with the score; "?" when unrated) and the marks of the label's eight main rows in the label's order (`rowMarks`: a rule the report does not carry is ?).
  - Order: checked tokens by risk (the score; an unrated token by the top of its range), then the waiting ones, then the failed ones.
  - The heavy rule is the progress bar, with "12 / 25 checked" under it; screen readers hear the start and the end only.
  - A row opens to the token's full label (`FactsLabel nested`). The strip ends with its legend, the attribution and the disclaimer.

### No LLM layer (out of scope)
- By the user's decision (2026-12-06) there is no LLM layer: every report text comes from the templates in `glossary.ts`, and the app needs no AI key (`ANTHROPIC_API_KEY` was taken out of `.env.example`).

### Keys and security (a leaked key gets the project disqualified from the hackathon)
- Keys live **only in `.env`**. `.env` is in `.gitignore`. The repo holds only `.env.example`, with fake values.
- No key is ever written into **code, logs, tests, commits or the chat**. Tests use only obviously fake values (`CG-test-not-a-real-key...`).
- The content of `.env` is never read or printed. If needed, only the variable **names** are checked.
- The client keeps the key in an ES private field (`#apiKey`), sends it only in the header and masks it in error messages. This behaviour has tests; they must not be removed.
- `SOLANA_RPC_URL` is also treated as a secret, because a provider URL can carry `?api-key=`. The RPC client keeps the URL in a private field (`#url`). The URL never reaches error messages, the snapshot, logs or the report; the path in the snapshot is just `getAccountInfo/<mint>`. This has tests too.

### CoinGecko API
- The paid (Analyst) key is used. Base URL `https://pro-api.coingecko.com/api/v3` (`/onchain` is added for onchain), header `x-cg-pro-api-key` (verified in the docs). Authentication by query string is **not** used.
- Requests are cached: the same request is kept for `coingecko.cacheTtlSeconds` (**60 s**, in `config.ts`), and identical concurrent requests are merged into one.
- The rate limit is respected on the client side: `COINGECKO_RATE_LIMIT_PER_MIN` when it is set, otherwise `coingecko.rateLimitPerMinute` in `config.ts` (pro **400**, under the Analyst plan's 500 a minute; keyless 30, which the client caps to the measured 4). The API server's startup line says which one applies. On a 429, `Retry-After` is honoured and the request is retried once. If the header is 0 or invalid, the client waits 2 s in pro mode and 60 s in keyless mode.
- Endpoints and fields are **never guessed**. If a new field is needed, it is first verified in the documentation: fetch the endpoint page with `.md` appended (e.g. `https://docs.coingecko.com/reference/token-info-contract-address.md`) or search the docs MCP (`https://docs.coingecko.com/mcp`, tool name **`search_coingecko_api`**). Then update [docs/endpoints.md](docs/endpoints.md).
- **Keyless development mode = "limited mode":** If `COINGECKO_API_KEY` is empty, or `FORCE_LIMITED_MODE=1` is set (to try limited mode without touching `.env`), the client uses `https://api.geckoterminal.com/api/v2` for onchain and `https://api.coingecko.com/api/v3` for coin data. Analyst+ endpoints are not called in this mode; they are reported as `requires_api_key`. This mode **never kicks in silently**: the scripts and the API server warn at startup and name the cause, and `RiskAssessment.limitedMode.active` is true. The public API's per-IP limit was measured: requests are slowed to 4 a minute (15 s apart) and the pool scan is limited to 3 pages ([docs/endpoints.md](docs/endpoints.md), Note 3). **The UI and the report must show it clearly as "limited mode"**: the report has its lines, and the web page shows a banner from `/api/health` before any check, the report's line on the label and its details line under it.
- **Perspective of pool figures:** The token pools endpoint gives `transactions` and `price_change_percentage` for the queried token. The pools multi and pool endpoints give them for the base token. This is kept in `EndpointSpec.poolFiguresPerspective`, and flipping follows it.

### Every output shown to users
- Wherever CoinGecko data is shown, there is attribution: "**Data provided by CoinGecko**" + a link to `https://www.coingecko.com` ([attribution guide](https://brand.coingecko.com/resources/attribution-guide)).
- Reports carry a short disclaimer line: this is a security tool, **not investment advice**.

### Report (`src/report/`)
- It is template-based and uses only the figures in `RiskAssessment`. `TokenReport` has two layers: `summary` (the default view) and `details`. The attribution (`attribution`) and the disclaimer (`disclaimer`) sit under both views. `token` is the title's name and symbol alone ("Unknown token" without them), for the label's token line.
- Every item also carries its label row, `ReportItem.fact` (`ReportFact`): name, technical term, value, mark, statement, floor note, source, rule and threshold in separate fields, from the same figures as its `text`. `details.confidenceNote` is the share of the check that could be run (and the range when it is shown).
  - The row names stay plain ("Minting right", "Basma yetkisi"). `term` (`factTerm` in the glossary) is the English technical term behind such a name, in both languages ("mint authority", "freeze authority"); the web shows it in parentheses on an open row and in "What we check".
  - The "Volume vs. exit liquidity" value is always both amounts in compact dollars, rounded down (`format.usdCompact`): "$690K volume / $230K liquidity", "$1.7M volume / < $1 liquidity". Turkish writes the scale as a word before "$", since "B" would read as "milyar": "hacim 690 bin $ / likidite 230 bin $", "1,2 mn $", "3,4 mr $" (`dollarsCompact` in the glossary; the user's decision, 2026-12-06). The ratio stays in the statement and the threshold.
- The **summary** is written in plain language. It has no technical terms such as source, rule, threshold, confidence, range or endpoint names. Its parts:
  - the title: the token's name and symbol, or "Unknown token" / "Bilinmeyen token" without them (the address has its own line and is never shown as a name),
  - a one-sentence verdict: the band, the score and the reasons of triggered floors; if missing data could raise the band, the top of the range is added too,
  - the limited-mode line (only when active),
  - the "Some data is missing" line: only when confidence is below `config.summary.minConfidence` (80%); the missing topics are named in plain words,
  - at most 3 risks, with their figures:
    - triggered floors first, then points;
    - the list is never padded, and recent trades that only support are not listed;
    - rules in `config.summary.technicalRules` (gtScoreDetails, gtScore, volumeToLiquidity) are listed only if they change the band;
    - exit liquidity is explained in one short sentence: "the most money you could take out of the pools by selling the token",
  - a "What should you do?" line: one short, factual sentence for the strongest triggered floor (`summary.floorAdvice`, e.g. "Liquidity has been pulled: if you buy, you most likely won't be able to sell."), otherwise safety guidance by band. It is not investment advice, and the word "safe" is never used anywhere. `summary.advice.text` stands alone after the risk list (the CLI, whose text names the band: "Low risk: …"); `summary.advice.labelText` is for the label, which shows the band right above it and the rows below: the same floor sentence, or the band's guidance without the band's name (`summary.labelAdvice`).
  - Sell pressure that is not a risk does not appear in the summary.
- The **details** contain:
  - the score line (confidence, range) and its explanation,
  - the sources that could not be reached in limited mode,
  - the unknowns,
  - every risk (with floor notes),
  - the sell-pressure block: the trades window is always visible; when there is no risk, "-" is used instead of ✓,
  - info lines, other checks and the data time.

  Each item has its source (endpoint + fields; "Solana RPC (mint account)" for the mint account), its rule and the matched threshold. The threshold is worded in the reader's language from `Finding.step`. The long definition of exit liquidity is here too.
- In the CLI, `npm run report` prints the summary and `--details` the full report.
- All report text shown to users lives in `glossary.ts`. Turkish templates never attach a suffix to a number ("Label: value") and speak to the reader as "sen".
- The report carries the headings of its detail lists (`details.sectionHeadings`), so the CLI and the web word them the same without the glossary.
- Lower bounds (age, dollars, duration) are rounded down. A figure that is not carried is written as "unknown".
- Whole dollars: "$22,942,609" in English, "22.942.609 $" in Turkish, the sign after the amount as in the compact form (`dollars` in the glossary; the user's decision, 2026-12-06).

### API and web page (`apps/api`, `apps/web`)
- `GET /api/health` answers `{ status: 'ok', limitedMode }`. `GET /api/check/:address` answers a `TokenCheck`: the headline figures and the report in TR and EN, so switching the language needs no new request.
- Errors have one shape, `{ error: { code, message, retryAfterSeconds?, looksLikeWallet? } }` (`api-contract.ts`):
  - `invalid_address` (400): checked as base58 before any check;
  - `not_a_token` (422): Solana RPC shows no token mint at the address (`NotATokenError`); CoinGecko is not called. `looksLikeWallet: true` when the address is a wallet;
  - `not_a_wallet` (422): a scan was asked for a token mint;
  - `scan_unavailable` (503): the server has no `SOLANA_RPC_URL`, so it cannot read a wallet;
  - `wallet_unreadable` (502): Solana RPC did not give the wallet's token accounts;
  - `rate_limited` (429, with `Retry-After`);
  - `not_found` (404) and `bad_request` (400, e.g. a malformed URL);
  - `internal_error` (500): the client gets no details; the server logs the error.
- Rate limit: a fixed window per client IP, `API_RATE_LIMIT_PER_MIN` checks a minute (default 10) and, apart from them, `API_SCAN_RATE_LIMIT_PER_MIN` wallet scans (default 1); `/api/health` is not limited. The CoinGecko client still paces the upstream calls on its own (`COINGECKO_RATE_LIMIT_PER_MIN`). The client IP comes from `X-Forwarded-For` through `TRUST_PROXY_HOPS` trusted proxies (`app.set('trust proxy', n)`): 3 on Render (measured 2026-12-12: "client, Cloudflare, Render's internal proxy"; set in `render.yaml`), 1 by default in production, 0 in development, where the header is ignored so a client cannot pick its own IP (tested in `apps/api/test/production.test.ts`). To measure the hops on a host, `DEBUG_IP=1` adds the temporary `GET /api/debug/ip` (`req.ip`, `req.ips`, the raw `X-Forwarded-For` and the hop count; it logs nothing and is never rate limited); without it the route does not exist (404).
- Solana RPC has one request budget per server (`solanaRpc` in `config.ts`): `SOLANA_RPC_RPS` requests a second (default 8, under the Helius free plan's 10), shared by checks and scans. An HTTP 429 is retried once after `Retry-After` (capped at `maxRetryAfterMs`; `retryAfterMs` when the header is missing or invalid); a second 429 is `rate_limited`. The URL never reaches the error.
- The server wires Solana RPC (`SOLANA_RPC_URL`) into every check and every scan, and says at startup when it is missing (wallet scans are then unavailable). It logs one line per check (address, score, band, time) and never an env value; the startup lines name modes and numbers only. Every API answer has `Cache-Control: no-store`.
- **Production** (`npm run build && npm start`; the build defines `__TOKEN_GUARD_PRODUCTION__`, NODE_ENV is not used): the server also serves `apps/web/dist` from the same address. A GET or HEAD for a path outside `/api` with no file extension gets `index.html` (`no-cache`); files under `/assets` (hashed) get `public, max-age=31536000, immutable`; a missing file and every unknown `/api` path are JSON 404s. No CORS headers at all: the page and the API share one origin. `/api/health` answers at once without calling anything outside (the host's health check). The server exits at startup when the web build is missing.
- `apps/web` imports only `@token-guard/core/browser`. `packages/core/test/browser.test.ts` checks that its runtime imports reach no Node module, no `env.ts` and no CoinGecko or RPC client.
- The page's own wording (form, status lines, errors, the empty box) lives in `apps/web/src/i18n.ts`, with the start language (`preferredLanguage`: saved choice, then `navigator.language`) and `rememberLanguage` (localStorage, in try/catch). Turkish speaks as "sen", and no text says "safe" (tested). `index.html` has `translate="no"` and `<meta name="google" content="notranslate">`, so a browser does not machine-translate the page over its own TR/EN switch. The report's wording comes from the API. The shared disclaimer is `DISCLAIMER_TEXT` in `glossary.ts`.
- The label (`FactsLabel.tsx`) shows, top to bottom: the token line and the short address with copy buttons, the verdict (band colour, mark and score), the advice, the data-gap and limited-mode lines, then one row per finding in a fixed order (`facts.ts`: eight main rows, then "Other signals"), the legend of the marks it uses, and its foot (data time in UTC, attribution, disclaimer). A row opens to what it means, its statement and its source, rule and threshold. The confidence note sits under the label. The page foot always carries the CoinGecko attribution (the user's request, 2026-12-13, after reading the attribution guide: "Data provided by CoinGecko" linked to https://www.coingecko.com, close to the data), and the disclaimer only while no label or wallet strip is shown. Colour means risk only (red, amber always under black, blue for low); no green, no ✓, no grey text.
- A first visit shows the recorded NIGHT check (`fixtures/demo/night-after-dec08-0925-pro.json`: pro key and Solana RPC, every rule with data; its pools no longer traded, so it shows the pull remembered (80, "less than $1 left, no trades in 24 hours"), "no trades in the last 24 hours" as known values and the extensions row as "none") under a dated "Example, recorded …" strip, with its verdict in outline. The older recordings stay for the tests. `?t=<address>` checks that address on load; "Copy link" copies such a link. While a check runs, the label's frame (with the short address) stands in its place; failures are notices in the same frame, in ink only.
- Fonts are bundled through `@fontsource` (Archivo Variable with its width axis, Fragment Mono for addresses); the page loads nothing from a CDN.

### Way of working
- Work in small, working steps. At the end of each phase, run `npm run check`, summarize what was done in 2-3 sentences and **stop**. Do not move to the next phase without the user's approval.
- Ideas may be taken from the Builder Kit examples, but copying and repainting them is forbidden (the jury rejects it).
- Commit only when the user asks. The user pushes.
- Local tool and agent folders never enter a commit: `.gitignore` ignores every dot-folder at the root (except `.github/` and `.vscode/`), `skills/`, `skills-lock.json` and `data/` (the user's decision, 2026-12-06). Never `git add -A` or `git add .`; add files by name.

## Technical notes

- Node ≥ 22, ESM (`"type": "module"`), TS `moduleResolution: bundler`. TS files run with `tsx`. Core exports its TS source directly through the `exports` field (no build step).
- **TypeScript 6:** the `types` default is now `[]`. Each package's tsconfig lists the types it needs explicitly (`node`, `vite/client`).
- **Vitest 5:** The root `test.projects` runs every workspace as its own project; the project name comes from the `name` field in `package.json`. Web tests are written with `react-dom/server` instead of jsdom; they build reports from `fixtures/demo/` with `toTokenCheck`.
- **Core entries:** `@token-guard/core` (everything, Node) and `@token-guard/core/browser` (Node-free, for the web). The web tsconfig has no Node types, so the web typecheck fails if the browser entry ever reaches Node code.
- **ESLint 10:** flat config. `typescript-eslint` recommended; for web, `reactHooks.configs.flat.recommended`.
- Numeric CoinGecko fields arrive as high-precision **strings**; they are stored raw, and conversion happens where a figure is used (`coingecko/numbers.ts`).
- Known data pitfalls are listed in the "Caveat and handling" column of [docs/endpoints.md](docs/endpoints.md):
  - inflated pool reserves (wash trading; filtered out by exit liquidity),
  - stale or one-sided reserves of pools with no 24h volume (only active pools count),
  - reliability of `pool_created_at`,
  - USDC having open authorities,
  - the trade `kind` field referring to the base token,
  - pool figures coming from a different perspective depending on the endpoint (only composition fields are read from pools/multi),
  - 300 trades covering only a few seconds on high-volume tokens,
  - the `label` field coming back empty,
  - CoinGecko leaving the mint and freeze authority fields empty (filled from the mint account),
  - CoinGecko answering 404 for an address it lists no pool for (a token without pools and a wallet look the same; "no pools" only for a known token),
  - Token-2022 extensions that look set but are not (a hook with no program, a null delegate), a newer fee setting not yet in effect (the higher counts), and an extension the node could not decode (unknown, never "none").

  The top pools list is not sorted by liquidity, and active pools come first ([docs/endpoints.md](docs/endpoints.md), Note 9). So the scan stops where the active pools end, and exit liquidity is a lower bound only when the page budget runs out first.

  Each pitfall has at least one test in [packages/core/test/risk/pitfalls.test.ts](packages/core/test/risk/pitfalls.test.ts).

## Phase status

- [x] **Phase 1:** monorepo skeleton, `.gitignore`/`.env.example`, this file, `docs/endpoints.md`, raw data script (core). Verified live with the pro key. *Approved (2026-12-05).*
- [x] **Phase 2:** risk engine (config + facts + rules + score + engine), pitfall tests, `assess` CLI, live trial with 5 tokens. Revised with the user's decisions (2026-12-05):
  - exit liquidity,
  - age floor,
  - honeypot and locked liquidity removed,
  - the `gt_verified` requirement kept,
  - the drained-pool floor (`LIQUIDITY_PULLED`), liquid staking SOL tokens and sell pressure with a short window added,
  - limited mode tried live; keyless requests set to the measured rate.

  *Approved (2026-12-05).* Showing limited mode in the UI comes in later phases.
- [x] **Phase 3:** TR/EN report module (`report/glossary.ts`, `format.ts`, `report.ts`), `report` CLI and its tests. Findings also carry the matched threshold step structurally (`Finding.step`). No LLM layer (later taken out of scope). *Approved (2026-12-05).*
- [x] **Phase 3 fixes:**
  - two-layer report (summary + details),
  - no jargon in the summary,
  - no ✓ in sell pressure,
  - exit liquidity explained in one sentence,
  - Solana RPC fallback for the authorities,
  - NIGHT demo recordings (`fixtures/demo/`).

  *Approved (2026-12-05).* Then, by the user's decision on the top pools ordering (Note 9): only active pools count and the scan runs until the active pools end (pro budget 20 pages); tried live with Bonk, JUP and USDC. The docs were moved to English.
- [x] **Phase 4:** the API and the web page.
  - `GET /api/check/:address` with Solana RPC wired in and a rate limit per client IP;
  - the web page: EN by default, a TR switch, the summary card with the details folded under it, and the CoinGecko attribution;
  - tried live with NIGHT and Bonk, through the API and in the browser.

  Fixes after the user's browser test (2026-12-05):
  - `NO_ACTIVE_EXIT` and `NO_TRUSTED_EXIT` floors 80 -> 60 (80 only for pulled liquidity);
  - CoinGecko request budget and cache time in `config.ts` (pro 400);
  - no machine translation, start language from the browser, the choice remembered;
  - not-a-token check over Solana RPC (`not_a_token`), `NO_POOLS`, "Unknown token" in the title;
  - advice sentences by floor reason, an "empty box" message;
  - `FORCE_LIMITED_MODE`, limited mode tried in the browser.

  *Approved (2026-12-06).*
- [x] **Phase 4 redesign:** the summary card replaced by the "Token Facts" / "Token Künyesi" label, by the user's decisions (2026-12-06): row fields in core (`ReportItem.fact`, `TokenReport.token`), ✕ for a floor or a level of at least `facts.severeLevel`, the recorded NIGHT example on a first visit, `?t=` links, web-design-guidelines audit. Screenshots taken at 1280 px and 390 px. *Approved (2026-12-06)*, with these last changes:
  - `TokenReport.token` approved;
  - technical terms in parentheses on an open row and in "What we check" ("Minting right (mint authority)");
  - NIGHT re-recorded with the pro key and Solana RPC as the first-visit example;
  - the label's advice never repeats the band's name (`advice.labelText`); the CLI text is unchanged;
  - the volume row always shows both amounts;
  - screenshots in `docs/screenshots/`, used in the README.
- [x] **Phase 5:** wallet scan.
  - first, by the user's decisions (2026-12-06): Phase 4 approved; no LLM layer (out of scope); Turkish compact dollars as "690 bin $", "1,2 mn $", "3,4 mr $"; a private GitHub repo as a backup;
  - core: token accounts over Solana RPC (`getTokenAccountsByOwner`), wallet detection (`looksLikeWallet`), `planWalletScan` with the token price endpoint (verified live, docs/endpoints.md Note 12);
  - API: `POST /api/scan` as an event stream, `CheckQueue`, a scan limit per IP;
  - web: the "Wallet Facts" strip, the paste and connect ways in, "Scan it instead?" on a wallet pasted as a token;
  - README "How Solana is used";
  - tried live in the browser: the user's wallet (empty on mainnet) and, by the user's choice, a public wallet with 30 tokens (25 checked, 5 left out); fixes after the test: one-line names, no "0 / 0 checked", focus after "Scan it instead?", short addresses in every not-a-token log line.

  *Approved (2026-12-06)*, with: Turkish whole dollars as "22.942.609 $"; `desktop-bonk.png` retaken, with its capture time under it and no live figures in the README text; local folders in `.gitignore`.
- [x] **Phase 6:** Token-2022 extensions (the user's spec, 2026-12-06).
  - core: the extensions read from the mint account (`parseExtensions`, shape verified live on PYUSD, docs/endpoints.md Note 13); the mint account is now read on every check; the `tokenExtensions` rule with the `PERMANENT_DELEGATE` floor; its TR/EN wording;
  - web: the "Token extensions" row, last of the eight main rows, and its column on the wallet strip;
  - tests: one mock RPC case per extension, the rule, score and report, and a Token-2022 pitfall block;
  - README "How Solana is used" updated;
  - tried live: PYUSD (a permanent delegate on mainnet) through the API and in the browser, TR and EN; the public 30-token wallet on the strip at 320 to 1280 px. Fixes after the trial: the full PYUSD answer recorded (8 extensions), "no fee now, but one can be set" for a 0% fee with an authority, "What we check" in the label's order, and on phones up to 420 px the token column keeps the width of its short mint while the eight mark columns share the rest.
  - by the user's decisions (2026-12-06): the issuer exemption for a permanent delegate (a verified issuer-controlled token gets a ! without the floor; PYUSD live: 20, low), the fee steps, weight 12 and the top of 80 without RPC kept, and the delegate sentence no longer repeated under its floor note;
  - then a logic fix by the user's decision (2026-12-08; docs/endpoints.md Note 14): a pull is remembered when the pools stop trading (`LIQUIDITY_PULLED` from the trusted side left in idle pools, ahead of `NO_ACTIVE_EXIT`; the exit value and reference pool from active pools only), and "no trades in the last 24 hours" is a known value for sell pressure, volume and price change;
  - NIGHT re-recorded (8 Dec, 09:25 UTC: 80, "liquidity pulled", extensions "none", 100%) as the first-visit example; README screenshots retaken with their capture dates.

  Committed as "Token-2022 extension checks". *Approved (2026-12-08)*, with: unknown idle leftovers keep 60 but lift the top of the range to 80; the shorter summary sentence "Money left in the pools you could sell into: less than $1. No trades in the last 24 hours." / "Satabileceğin havuzlarda kalan para: 1 dolardan az. Son 24 saatte hiç işlem olmamış."
- [x] **Phase 7:** production build and Render blueprint (the user's spec, 2026-12-08).
  - API: the web build from the same address (fallback to `index.html` outside `/api`, a year's cache for `/assets`), `PORT` first, `trust proxy` 1 in production, no CORS, a health check that calls nothing outside;
  - core: a Solana RPC request budget (`SOLANA_RPC_RPS`, default 8) and one retry on HTTP 429;
  - root `npm run build` (core typecheck, API bundle with Vite, web) and `npm start`; `render.yaml` (free, Frankfurt, Node 26.13.1, keys `sync: false`, `TRUST_PROXY_HOPS` 3 as measured);
  - README "Live demo" (https://token-guard-btga.onrender.com, live since 2026-12-12) and "Run locally";
  - tried locally with `npm run build && npm start` in the browser: the NIGHT example and a live NIGHT check, Bonk, and the public 30-token wallet (25 / 25 checked, streamed).

  Committed as "Phase 7: production build and Render blueprint". *Approved (2026-12-12)*, with: the proxy hops measured rather than guessed, through a temporary `GET /api/debug/ip` that exists only with `DEBUG_IP=1` (README "Deploying on Render").
- Out of scope: the LLM layer (the user's decision, 2026-12-06).
