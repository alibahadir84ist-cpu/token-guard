# Token Guard

"Long Tail" hackathon project (CoinGecko API x Superteam, Solana). Deadline: **15 December 2026**.

Token Guard is a security assistant for Solana tokens. The user enters a Solana token address. The app pulls on-chain data from the CoinGecko API, computes an explainable risk score from 0 to 100 and gives a plain report in Turkish or English. The target user is someone new to crypto who asks "is this safe?" before buying a token.

## Language

- **Everything in the repo is in English:** README.md, CLAUDE.md, docs/, code, comments, tests, commit messages, error messages and logs. Tests contain Turkish only where they check Turkish product text.
- The report text the product shows to users stays in **Turkish and English** ([packages/core/src/report/glossary.ts](packages/core/src/report/glossary.ts)). The web UI's default language is **English**; Turkish can be selected.
- **Talk to the user in Turkish** in the chat.

## Parts (no Telegram bot)

1. **packages/core**: CoinGecko client, risk engine and report generator. The API server uses this package.
2. **apps/api**: A small Express server. The web page sends the address here, and the server calls core. The CoinGecko key lives **only here**.
3. **apps/web**: A simple web page with Vite + React. It has an address box, a report card and a TR/EN switch. A Solana wallet will also be connected (`@solana/wallet-adapter`, Wallet Standard; Phantom, Solflare, Jupiter), and every SPL token in the wallet will be scanned in one go. The web page **never** goes to CoinGecko directly.

## Folder structure

```
token-guard/
├─ CLAUDE.md
├─ README.md
├─ docs/endpoints.md            # signal → endpoint → field map (source of truth for data)
├─ package.json                 # npm workspaces: packages/*, apps/*
├─ tsconfig.base.json           # shared strict TS settings
├─ eslint.config.js             # ESLint 10 flat config (+ react-hooks for apps/web)
├─ vitest.config.ts             # Vitest 5 projects: packages/*, apps/*
├─ .env.example                 # fake placeholder values only
├─ fixtures/demo/               # saved `assess --json` runs for demos and tests (NIGHT before/after the pull)
├─ packages/core/
│  ├─ src/coingecko/            # client (cache, rate limit, onchain + core roots), endpoints, snapshot (pool scan), numbers, raw types
│  ├─ src/risk/config.ts        # THE single file for rule weights, thresholds, floors, bands and the pool scan budget
│  ├─ src/risk/facts.ts         # raw sections -> normalized facts (exit liquidity, pool activity, perspective, trade flow, issuer)
│  ├─ src/risk/rules.ts         # one deterministic rule per config entry -> Finding (sources, threshold, notes)
│  ├─ src/risk/score.ts         # findings -> score, band, confidence, min-max range, floors
│  ├─ src/risk/engine.ts        # assessToken(snapshot) -> RiskAssessment
│  ├─ src/solana/address.ts     # base58 address validation
│  ├─ src/solana/rpc.ts         # Solana JSON-RPC: mint account (getAccountInfo) when CoinGecko leaves an authority empty
│  ├─ src/env.ts                # loads <repo root>/.env, builds the client
│  ├─ src/attribution.ts        # "Data provided by CoinGecko" + link
│  ├─ src/report/glossary.ts    # ALL user-facing TR/EN report wording (bands, rules, unknown reasons, lines)
│  ├─ src/report/format.ts      # Intl number/time formats per language; lower bounds rounded down
│  ├─ src/report/report.ts      # buildReport(assessment, lang) -> TokenReport { summary, details }; renderReportText()
│  ├─ scripts/fetch-raw.ts      # prints raw CoinGecko data for one token
│  ├─ scripts/assess.ts         # runs the risk engine on tokens, prints findings + comparison table
│  ├─ scripts/report.ts         # prints TR/EN reports, live or from saved `assess --json` output
│  └─ test/                     # test/risk/pitfalls.test.ts = one block per known data pitfall; test/report/, test/solana/
├─ apps/api/                    # Express: src/app.ts (createApp), src/server.ts, test/
└─ apps/web/                    # Vite + React: index.html, src/, test/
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
| `npm run dev -w @token-guard/api` | Starts the API (port 8787) |
| `npm run dev -w @token-guard/web` | Starts the web app (proxies `/api` requests to 8787) |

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
- **Exit liquidity floors** (`exitLiquidity.exitFloors`):
  - Below $1,000: at least 80 points (`LIQUIDITY_PULLED`, "liquidity pulled", "very high risk").
  - Below $10,000: at least 50 points.
  - If there is no trusted-pair pool at all, the floor is the same, and the reason is `NO_TRUSTED_EXIT`.
  - If trusted-pair pools exist but none is active, the floor is the same, and the reason is `NO_ACTIVE_EXIT` ("no trades in its trusted pools for 24 hours").
- **Sell pressure:** If the window of the recent trades is shorter than 1 hour (`sellPressureTrades.shortWindow`), the main source is the 24h counts of the pools. Recent trades only support (weight 1). The window length is always shown in the report.
- **Age floor:** A token younger than 1 day gets at least 50 points, a token younger than 7 days at least 30 points (`poolAge.ageFloors`). Reason code `VERY_NEW_TOKEN` ("very new token"). Every floor is reported with a reason code (`floorsApplied[].reason`).
- **Mint and freeze authority:** CoinGecko's `"yes"` / `"no"` answer is used first. If CoinGecko leaves the field empty and `SOLANA_RPC_URL` is set, the mint account is read from Solana RPC (`getAccountInfo`, jsonParsed; SPL Token and Token-2022). `null` means the authority was removed (closed). The source is written in the report as "Solana RPC (mint account)" (note code `AUTHORITY_FROM_RPC`). If neither source has it, the report says "unknown"; it is never taken as closed.

### LLM summary (optional)
- If `ANTHROPIC_API_KEY` is set, an LLM writes the report text more naturally, but uses **only the figures the engine gives**.
- If it is not set, the template-based report is used. The app works **fully without an LLM**.

### Keys and security (a leaked key gets the project disqualified from the hackathon)
- Keys live **only in `.env`**. `.env` is in `.gitignore`. The repo holds only `.env.example`, with fake values.
- No key is ever written into **code, logs, tests, commits or the chat**. Tests use only obviously fake values (`CG-test-not-a-real-key...`).
- The content of `.env` is never read or printed. If needed, only the variable **names** are checked.
- The client keeps the key in an ES private field (`#apiKey`), sends it only in the header and masks it in error messages. This behaviour has tests; they must not be removed.
- `SOLANA_RPC_URL` is also treated as a secret, because a provider URL can carry `?api-key=`. The RPC client keeps the URL in a private field (`#url`). The URL never reaches error messages, the snapshot, logs or the report; the path in the snapshot is just `getAccountInfo/<mint>`. This has tests too.

### CoinGecko API
- The paid (Analyst) key is used. Base URL `https://pro-api.coingecko.com/api/v3` (`/onchain` is added for onchain), header `x-cg-pro-api-key` (verified in the docs). Authentication by query string is **not** used.
- Requests are cached: the same request is kept for **60 s**, and identical concurrent requests are merged into one.
- The rate limit is respected: client-side `COINGECKO_RATE_LIMIT_PER_MIN` (default 30). On a 429, `Retry-After` is honoured and the request is retried once. If the header is 0 or invalid, the client waits 2 s in pro mode and 60 s in keyless mode.
- Endpoints and fields are **never guessed**. If a new field is needed, it is first verified in the documentation: fetch the endpoint page with `.md` appended (e.g. `https://docs.coingecko.com/reference/token-info-contract-address.md`) or search the docs MCP (`https://docs.coingecko.com/mcp`, tool name **`search_coingecko_api`**). Then update [docs/endpoints.md](docs/endpoints.md).
- **Keyless development mode = "limited mode":** If `COINGECKO_API_KEY` is empty, the client uses `https://api.geckoterminal.com/api/v2` for onchain and `https://api.coingecko.com/api/v3` for coin data. Analyst+ endpoints are not called in this mode; they are reported as `requires_api_key`. This mode **never kicks in silently**: the scripts and the API server warn at startup, and `RiskAssessment.limitedMode.active` is true. The public API's per-IP limit was measured: requests are slowed to 4 a minute (15 s apart) and the pool scan is limited to 3 pages ([docs/endpoints.md](docs/endpoints.md), Note 3). **The UI and the report must show it clearly as "limited mode"** (a requirement for later phases).
- **Perspective of pool figures:** The token pools endpoint gives `transactions` and `price_change_percentage` for the queried token. The pools multi and pool endpoints give them for the base token. This is kept in `EndpointSpec.poolFiguresPerspective`, and flipping follows it.

### Every output shown to users
- Wherever CoinGecko data is shown, there is attribution: "**Data provided by CoinGecko**" + a link to `https://www.coingecko.com` ([attribution guide](https://brand.coingecko.com/resources/attribution-guide)).
- Reports carry a short disclaimer line: this is a security tool, **not investment advice**.

### Report (`src/report/`)
- It is template-based and uses only the figures in `RiskAssessment`. `TokenReport` has two layers: `summary` (the default view) and `details`. The web UI shows them separately; the future LLM layer will use the same structure. The attribution (`attribution`) and the disclaimer (`disclaimer`) sit under both views.
- The **summary** is written in plain language. It has no technical terms such as source, rule, threshold, confidence, range or endpoint names. Its parts:
  - a one-sentence verdict: the band, the score and the reasons of triggered floors; if missing data could raise the band, the top of the range is added too,
  - the limited-mode line (only when active),
  - the "Some data is missing" line: only when confidence is below `config.summary.minConfidence` (80%); the missing topics are named in plain words,
  - at most 3 risks, with their figures:
    - triggered floors first, then points;
    - the list is never padded, and recent trades that only support are not listed;
    - rules in `config.summary.technicalRules` (gtScoreDetails, gtScore, volumeToLiquidity) are listed only if they change the band;
    - exit liquidity is explained in one short sentence: "the most money you could take out of the pools by selling the token",
  - a "What should you do?" line: safety guidance by band. It is not investment advice, and the word "safe" is never used anywhere.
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
- Lower bounds (age, dollars, duration) are rounded down. A figure that is not carried is written as "unknown".

### Way of working
- Work in small, working steps. At the end of each phase, run `npm run check`, summarize what was done in 2-3 sentences and **stop**. Do not move to the next phase without the user's approval.
- Ideas may be taken from the Builder Kit examples, but copying and repainting them is forbidden (the jury rejects it).
- Commit only when the user asks.

## Technical notes

- Node ≥ 22, ESM (`"type": "module"`), TS `moduleResolution: bundler`. TS files run with `tsx`. Core exports its TS source directly through the `exports` field (no build step).
- **TypeScript 6:** the `types` default is now `[]`. Each package's tsconfig lists the types it needs explicitly (`node`, `vite/client`).
- **Vitest 5:** The root `test.projects` runs every workspace as its own project; the project name comes from the `name` field in `package.json`. Web tests are written with `react-dom/server` instead of jsdom.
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
  - CoinGecko leaving the mint and freeze authority fields empty (filled from the mint account).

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
- [x] **Phase 3:** TR/EN report module (`report/glossary.ts`, `format.ts`, `report.ts`), `report` CLI and its tests. Findings also carry the matched threshold step structurally (`Finding.step`). No LLM layer yet; it will stay optional. *Approved (2026-12-05).*
- [x] **Phase 3 fixes:**
  - two-layer report (summary + details),
  - no jargon in the summary,
  - no ✓ in sell pressure,
  - exit liquidity explained in one sentence,
  - Solana RPC fallback for the authorities,
  - NIGHT demo recordings (`fixtures/demo/`).

  *Approved (2026-12-05).* Then, by the user's decision on the top pools ordering (Note 9): only active pools count and the scan runs until the active pools end (pro budget 20 pages); tried live with Bonk, JUP and USDC. The docs were moved to English.
- [ ] Next phases: API route and web UI (phase 4), optional LLM layer, wallet scan
