# CoinGecko endpoint map (Solana)

Shows which CoinGecko endpoint, which field and which rule each risk signal comes from.

- **Source:** docs.coingecko.com endpoint pages (OpenAPI schemas) and docs MCP searches (`https://docs.coingecko.com/mcp`, tool name `search_coingecko_api`). Verified on 2026-12-05. Items marked "verified live" were checked against real responses with a pro key.
- **Base URLs (pro):** `https://pro-api.coingecko.com/api/v3/onchain` for onchain, `https://pro-api.coingecko.com/api/v3` for coin endpoints. Authentication uses the `x-cg-pro-api-key` header (no query string, so the key never lands in URLs or logs).
- **Network id:** `solana`.
- **Single source in code:** [packages/core/src/coingecko/endpoints.ts](../packages/core/src/coingecko/endpoints.ts). Rule weights and thresholds: [packages/core/src/risk/config.ts](../packages/core/src/risk/config.ts).
- **Plan column:** "All" = every paid plan (Basic included). "Analyst+" = Analyst, Lite, Pro, Enterprise ([endpoint overview](https://docs.coingecko.com/reference/endpoint-overview)).

## Endpoints used

| Short name | Endpoint | Plan | Documentation |
| - | - | - | - |
| Token info | `GET /onchain/networks/solana/tokens/{address}/info` | All | [token-info-contract-address](https://docs.coingecko.com/reference/token-info-contract-address) |
| Token data | `GET /onchain/networks/solana/tokens/{address}` | All | [token-data-contract-address](https://docs.coingecko.com/reference/token-data-contract-address) |
| Top pools | `GET /onchain/networks/solana/tokens/{address}/pools?include_gt_community_data=true&page=N` | All (pages after 10: Analyst+) | [top-pools-contract-address](https://docs.coingecko.com/reference/top-pools-contract-address) |
| Pools multi | `GET /onchain/networks/solana/pools/multi/{addr1,addr2,...}?include_composition=true` | All (30 addresses per call, Analyst+ 50) | [pools-addresses](https://docs.coingecko.com/reference/pools-addresses) |
| Top holders | `GET /onchain/networks/solana/tokens/{address}/top_holders?holders=10` | Analyst+ | [top-token-holders-token-address](https://docs.coingecko.com/reference/top-token-holders-token-address) |
| Token trades | `GET /onchain/networks/solana/tokens/{address}/trades?trading_period=1d` | Analyst+ | [token-trades-contract-address](https://docs.coingecko.com/reference/token-trades-contract-address) |
| Coin data | `GET /coins/{coingecko_coin_id}?localization=false&tickers=false&market_data=false&sparkline=false` | All, Demo and keyless included | [coins-id](https://docs.coingecko.com/reference/coins-id) |
| Mint account *(not CoinGecko)* | Solana JSON-RPC `getAccountInfo(mint, { encoding: "jsonParsed", commitment: "confirmed" })`, URL `SOLANA_RPC_URL` | Independent of the CoinGecko plan | Response shape verified live (2026-12-05), see Note 10 |
| Token price *(wallet scan only)* | `GET /onchain/simple/networks/solana/token_price/{addr1,addr2,...}` | All (30 addresses per call, Analyst+ 100) | [onchain-simple-price](https://docs.coingecko.com/reference/onchain-simple-price); response verified live (2026-12-06), see Note 12 |
| Token accounts *(not CoinGecko, wallet scan only)* | Solana JSON-RPC `getTokenAccountsByOwner(wallet, { programId }, { encoding: "jsonParsed", commitment: "confirmed" })`, once for SPL Token and once for Token-2022 | Independent of the CoinGecko plan | See Note 12 |

**Top pools pagination:** Each page returns 20 pools. There is no sort by age (only `h24_volume_usd_liquidity_desc`, `h24_tx_count_desc`, `h24_volume_usd_desc`), so pages are walked in order to find the oldest pool. The scan stops at whichever comes first:
- a short page: the list is exhausted;
- the first page that lists an **inactive** pool (24h volume at most `config.poolScan.inactiveMaxVolumeUsd`, which is 0): the endpoint lists active pools first (measured live, Note 9), so no active pool comes after it. A pool whose volume cannot be read does not stop the scan;
- the page budget `config.poolScan.maxPages`: 20 pages (400 pools) in pro mode, 3 pages (60 pools) in keyless mode (Note 3).

If a later page fails, the earlier pages are kept and the scan is marked "incomplete". **The list is not sorted by liquidity** (measured live, Note 9), so only active pools count toward exit liquidity: it is exact once the active pools end, and a lower bound when the page budget runs out first. Pool age reads every scanned pool, so for it any stop before the end of the list leaves a lower bound.

**Pools multi (composition):** Called only for **active** pools whose counterpart is a trusted quote token (see Exit liquidity). At most 100 pools are looked up. The per-call address limit is 50 in pro mode and 30 in keyless mode; both limits come from the docs. If a later call fails, the earlier results are kept and the lookup is marked "incomplete". **Only four composition fields** are read from this endpoint: `base_token_liquidity_usd`, `quote_token_liquidity_usd` and the balances. Its `transactions` and `price_change_percentage` are from the base token's perspective, so they are not used (Note 5).

**Coin data** is called only when the token is listed on CoinGecko (`coingecko_coin_id` set) and the mint or freeze authority is open. Whether an authority is open comes from CoinGecko or, when CoinGecko leaves it empty, from the mint account. Otherwise it is `skipped`.

**Mint account** is read once per check when `SOLANA_RPC_URL` is set: `checkToken` reads it before any CoinGecko call to tell a token from any other account (Note 11), and hands it to the snapshot. The snapshot uses it only when CoinGecko gives `mint_authority` or `freeze_authority` as something other than `"yes"` / `"no"` (empty, `null`); otherwise the section is `skipped`. One call covers both authorities. If that first read failed for a reason other than "no account" or "not a mint", the snapshot reads it again when it needs it. The RPC URL can contain a provider key, so it is kept like a secret: it never reaches error messages, the snapshot, logs or the report; the path in the snapshot is just `getAccountInfo/<mint>`.

**Wallet scan** (`POST /api/scan`, `config.walletScan`): the address's account is read first (`getAccountInfo`); a token mint is refused (`not_a_wallet`), while a wallet, or an address with no account at all (a wallet without SOL can still hold tokens), goes on. The token accounts are read over Solana RPC and summed by mint; empty accounts and NFTs (0 decimals and a raw amount of 1) are skipped. Up to `walletScan.maxTokens` tokens are checked (pro 25, keyless 3). Only when the wallet holds more is the **token price** endpoint called, in batches of `walletScan.priceBatchSize` (pro 100, keyless 30, the documented limits), to keep the largest holdings by dollar value (balance × price); tokens without a price come last. If no price can be read, the first tokens in Solana's order are kept and the strip says so (`selection: unranked`). A price only chooses which tokens are checked: it never enters a check or a score. Each chosen token then gets the same check as `GET /api/check`, through a queue on the server (`walletScan.concurrentChecks`: pro 4, keyless 1) that shares a check between scans and keeps it for `walletScan.checkCacheTtlSeconds` (300 s). Every CoinGecko call still goes through the client's one budget (`COINGECKO_RATE_LIMIT_PER_MIN`).

**Call count:** A scan makes at most 27 CoinGecko calls in pro mode and at most 8 in keyless mode.
- **Pro mode:** 5 parallel calls, up to 19 extra pool pages, 2 composition calls, 1 coin data. The scan usually stops earlier, where the active pools end (Bonk: 11 pages, JUP: 13). At most 27 calls fit the client's default limit of 30 a minute (`COINGECKO_RATE_LIMIT_PER_MIN`), so one check does not wait; checks in quick succession are queued.
- **Keyless mode:** 3 parallel calls, 2 extra pool pages, 2 composition calls, 1 coin data. Top holders and trades are not called in this mode.
- **A new token with few pools:** about 6 calls.
- **Solana RPC:** 1 extra call when CoinGecko leaves an authority empty. It does not count toward the CoinGecko budget.

The same request is cached for 60 s.

## Signal → endpoint → field → rule

| Signal | Rule (`config.rules`) | Endpoint | Field(s) used | Plan | Caveat and handling |
| - | - | - | - | - | - |
| Exit liquidity (USD) | `exitLiquidity` | Top pools (every scanned page) + Pools multi (`include_composition=true`) | `relationships.base_token` / `quote_token`; `volume_usd.h24`; the counterpart's `base_token_liquidity_usd` or `quote_token_liquidity_usd` value | All | **Exit liquidity** is the total dollar value of the trusted tokens sitting opposite the token in its active pools; selling the token can take at most this much out of the pools.<br>• **Counted pools:** only those whose counterpart is on the `config.exitLiquidity.trustedQuoteTokens` list. The list is SOL, USDC, USDT and liquid staking SOL tokens (JitoSOL, bSOL, mSOL, JupSOL); matched by mint address, not by symbol.<br>• **Active pools only:** a pool with no 24h volume (`volume_usd.h24` at most `config.poolScan.inactiveMaxVolumeUsd` = 0) is left out, because its reserve can be stale or one-sided (Note 9). Such pools are listed in the report data (`INACTIVE_POOLS_NOT_COUNTED`). A pool whose volume cannot be read is not counted either and makes the total a lower bound (`EXIT_LIQUIDITY_PARTIAL`).<br>• **Counted side:** only the counterpart side. The token's own side is not counted.<br>• **`reserve_in_usd` is not used:** it counts both sides and swells with an inflated pair price (Note 6).<br>• **Pools not counted** (untrusted pairs) are listed in the report (`POOLS_NOT_COUNTED`).<br>• **Missing composition:** if a pool has no composition, it is not counted and the total becomes a lower bound (`EXIT_LIQUIDITY_PARTIAL`). If none has it, the result is "unknown"; nothing is guessed.<br>• **No trusted-pair pool:** the measurement is 0.<br>• **No pool at all:** the measurement is 0. That is an empty list, or a 404 for an address known to be a token (token info has it, or the mint account was read); a 404 without that proof stays "unknown" (Note 11).<br>• **Reference pool** = the active pool with the highest exit liquidity.<br>• **Floors** (`exitFloors`):<br>&nbsp;&nbsp;– Below $1,000: at least 80 points. Reason `LIQUIDITY_PULLED` ("liquidity pulled", TR "likidite çekilmiş"); this score falls in the "very high risk" (critical) band.<br>&nbsp;&nbsp;– Below $10,000: at least 50 points (`LOW_EXIT_LIQUIDITY`).<br>&nbsp;&nbsp;– An exit that is missing rather than pulled gets its own floor (`missingExitFloors`, user's decision 2026-12-05: 80 is for pulled liquidity alone). Each is 60 points, the "high risk" band:<br>&nbsp;&nbsp;&nbsp;&nbsp;· no pool at all: `NO_POOLS` ("no trading pools found on known DEXes", TR "bilinen DEX'lerde işlem havuzu bulunamadı");<br>&nbsp;&nbsp;&nbsp;&nbsp;· no trusted-pair pool: `NO_TRUSTED_EXIT` ("no trusted exit", TR "güvenilir çıkış yok");<br>&nbsp;&nbsp;&nbsp;&nbsp;· trusted-pair pools exist but none is active: `NO_ACTIVE_EXIT` ("no trades in the last 24 hours", TR "son 24 saatte hiç işlem yok").<br>&nbsp;&nbsp;– If exit liquidity is unknown, the top of the range rises to 80. |
| Pool age | `poolAge` | Top pools (every scanned page) | `pool_created_at` | All | The oldest date among **all** scanned pools is used, including those left out of exit liquidity (inactive ones too). A pool holding the token cannot be older than the token, so this is a safe lower bound. If no pool has a date, the result is "unknown". It is always a **lower bound**: the scan can be incomplete (page budget, or a stop where the active pools end) and in old pools the field can be newer than the real date (Orca SOL/USDC returns `2026-05-01`). The report shows it as "at least N days".<br>• **Age floor** (`poolAge.ageFloors`, reason `VERY_NEW_TOKEN` = "very new token", TR "çok yeni token"): a token younger than 1 day gets at least 50 points, a token younger than 7 days at least 30 points.<br>• If the age is unknown, the top of the range rises to 50.<br>• Since the age is a lower bound, an incomplete scan can only make a floor apply when it should not, which is the safe direction. |
| Mint authority | `mintAuthority` | Token info + Coin data; Mint account (Solana RPC) when CoinGecko is empty | `mint_authority` (`"yes"` / `"no"` / empty), `coingecko_coin_id`, `gt_verified`, `categories`; `data.parsed.info.mintAuthority` in the mint account | All | **CoinGecko can leave it empty** (NIGHT, 2026-12-05). The value is then read from the mint account: `null` = authority removed (closed), an address = open. Note code `AUTHORITY_FROM_RPC`; source `solana-rpc-mint-account`, shown in the report as "Solana RPC (mint account)". If neither source has it (RPC not set, or it failed), the result is "unknown", never closed (Note 10). An open authority on an **issuer-controlled** token is shown as "info", not scored as risk. Two conditions make a token issuer-controlled: its CoinGecko category must be an issuer type (stablecoin, wrapped, bridged, tokenized; the patterns are in the config, there is no hand-kept token list) and the token must be `gt_verified`. A meme category cancels the exemption. Being listed and verified is not enough on its own. If the category lookup fails, it stays a risk (`ISSUER_STATUS_UNKNOWN`). |
| Freeze authority | `freezeAuthority` | Token info + Coin data; Mint account (Solana RPC) when CoinGecko is empty | `freeze_authority` and the fields above; `data.parsed.info.freezeAuthority` in the mint account | All | Same logic as the mint authority. For USDC both authorities come out as "info" (category: Stablecoins). |
| Holder concentration (top 10) | `holderConcentration` | Token info, otherwise Top holders | `holders.distribution_percentage.top_10`; as a fallback, the sum of `holders[].percentage` in `top_holders` | All / Analyst+ | **Beta**. The `label` field is not used: it came back `null` for all of USDC's top 10 holders. Exchange and LP wallets cannot be told apart, so the report always carries the note "the top 10 holders may be exchange or pool wallets". The two sources gave exactly the same total for USDC (37.4129). |
| Sell pressure (recent trades, USD) | `sellPressureTrades` | Token trades | `from_token_address`, `to_token_address`, `volume_in_usd`, `block_timestamp`, `is_anomalous` | Analyst+ | **`kind` is not used**: it refers to the pool's base token (verified live). Direction comes from the addresses: `to` = token is a buy, `from` = token is a sell. `is_anomalous` trades are skipped. A page returns at most 300 trades; on busy tokens that covers a few seconds to a few minutes. The covered time span is always shown in the report (`TRADES_WINDOW`).<br>• **Short window** (`shortWindow`, under 1 hour): the recent trades only support, and their weight drops from 5 to 1. The main source is then the 24h counts of the trusted-pair pools (`sellPressurePools`, weight 5). Note code `TRADES_SUPPORTING_ONLY`.<br>• A window of exactly 1 hour is not short.<br>• If the window is unknown (e.g. keyless mode), the weight stays 5 and it counts as uncertainty. |
| Sell pressure (24h transaction counts) | `sellPressurePools` | Top pools | `transactions.h24.buys/sells`, `relationships.base_token` | All | Only active pools paired with a trusted quote are summed, because the transactions of wash-traded pools are fake (an inactive pool has no 24h transactions anyway). **The perspective depends on the endpoint (verified live, Note 5):** the token pools endpoint gives the counts from the **queried token's** perspective, so they are not flipped. Pools multi and pool endpoints give them from the base token's perspective; a count from them is flipped when the token is on the quote side (`toTokenPerspective`). Window: 24 hours. |
| 24h volume / exit liquidity ratio | `volumeToLiquidity` | Top pools + Pools multi | Sum of `volume_usd.h24` of the counted pools ÷ the exit liquidity of the same pools | All | Numerator and denominator come from the same set of pools. A very high ratio points to wash trading, a very low one to a dead market. If exit liquidity is 0, it becomes "not applicable". |
| Price change (24h) | `priceChange24h` | Top pools | `price_change_percentage.h24` | All | In the token pools endpoint this value is the **queried token's** price change (verified live). It is read from the **reference pool** (the active pool with the highest exit liquidity). |
| CoinGecko trust score | `gtScore` | Token info | `gt_score` | All | [How GT Score is calculated](https://support.coingecko.com/hc/en-us/articles/38381394237593-What-is-GT-Score-How-is-GT-Score-calculated). |
| Community reports *(extra, low weight)* | `communityReports` | Top pools (`include_gt_community_data=true`) | `community_sus_report` | All | Reports are about a pool. Only pools paired with a trusted quote where the token is the base are considered, active or not (a report on a dead pool is still a warning); if there is no such pool, the result is "not applicable". |
| GT score details *(extra, low weight)* | `gtScoreDetails` | Token info | `gt_score_details.{pool,transaction,creation,info,holders}` | All | USDC gets `creation=0`, so its weight is kept low. |

The weight of an extra signal cannot exceed `config.maxExtraWeight`; a test enforces this.

## Removed signals

| Signal | Why it was removed |
| - | - |
| Locked liquidity (`lockedLiquidity`, `locked_liquidity_percentage`) | The field is updated once a day and was always 0 in the Solana CLMM pools of the tested tokens, so it did not tell tokens apart reliably and made healthy tokens look risky. |
| Honeypot (`honeypot`, `is_honeypot`) | It came back empty for all 5 tested Solana tokens. It no longer takes part in the score or in the uncertainty range. |
| Volume/reserve sanity check (`poolSanity`) | Wash-traded pools produce volume too, so this check could not single them out (Note 6). Exit liquidity replaced it. |

## Notes

1. **Legitimate tokens can have an open authority.** USDC's mint and freeze authorities are open. The fix is the issuer check described in the Mint authority row.
2. **Numeric fields arrive as strings** (e.g. `"292447714.0188..."`). They are stored raw and turned into numbers in the engine (`toNumber`); an unreadable value becomes "unknown", never a guess.
3. **Keyless (limited) mode:** If `COINGECKO_API_KEY` is empty, `https://api.geckoterminal.com/api/v2` is used for onchain and `https://api.coingecko.com/api/v3` for coin data. Analyst+ endpoints are **never called** and are reported as `requires_api_key`. The assessment output has `limitedMode.active = true` and lists the missing sources in `unavailableSources`. The UI and the report must show this clearly as "limited mode" (TR "sınırlı mod").
   - **Rate limit (measured live, 2026-12-05):** The docs give no number. The limit is per IP, and failed requests count too. Results:
     - After a burst of 2-3 requests, requests were rejected with `429` and `Retry-After: 0`.
     - After a 70 s wait, 6 requests sent 12 s apart all went through.
     - Of 10 requests sent 6 s apart, 4 were rejected; in steady state about one request every 13 s went through.
   - **Client behaviour:**
     - In keyless mode requests are sent 15 s apart, evenly spaced (`KEYLESS_RATE_LIMIT_PER_MINUTE` = 4). `COINGECKO_RATE_LIMIT_PER_MIN` cannot raise this rate.
     - If `Retry-After` is 0 or invalid, the client waits 60 s and retries the request once.
     - The pool scan is limited to 3 pages. A scan makes at most 8 calls and takes about 2 minutes. If the list does not end within 3 pages, the scan is marked "incomplete" and pool age becomes a lower bound.
4. **Error codes** ([errors-and-rate-limits](https://docs.coingecko.com/docs/errors-and-rate-limits)): `10005` plan restriction, `10002` missing key, `10010` pro key sent to the wrong root. On a 429 response the `Retry-After` header is honoured and the request is retried once. If the header is 0 or invalid, the client waits 2 s in pro mode and 60 s in keyless mode.
5. **Perspective of pool counts and price change (verified live, 2026-12-05).** Two endpoints were compared at the same moment:
   - **Pools where USDC is the quote:** `buys` / `sells` in the token pools endpoint are the exact reverse of pools multi. For example the STELLAR/USDC pool returned 32/256 in token pools and 256/32 in pools multi.
   - **The pool's own trades:** STELLAR/USDC's trades of the last 24 hours had `kind` buy=260, sell=32. This shows that the pools multi counts are from the base token's perspective.
   - **Price change:** For the SOL/USDC pool the token pools endpoint gave -0.01% (USDC's change) and pools multi -13.875% (SOL's change).
   - **Pools where JUP is the base:** both endpoints gave exactly the same values.
6. **Inflated wash-traded pools: solved with exit liquidity (2026-12-05).**
   - **Old problem:** A volume/reserve sanity check was used. Fake pools such as MONERO/USDC also produced about $1 million of volume, so they passed the check. USDC's reference pool became MONERO/USDC.
   - **Composition evidence:** measured live with `include_composition=true`:
     - Of the MONERO/USDC pool's $8.1 billion "reserve", only about $120 is USDC.
     - The SOL/USDC pool holds $12.56 million of SOL and $1.16 million of USDC.
     - The inflated side is always the pair token's. A trusted token's side (SOL, USDC, USDT) takes real money, so it cannot be inflated.
   - **Fix:** See the Exit liquidity row.
   - **Live result (USDC):** 4 of 200 pools are trusted-paired. Exit liquidity $23.0 million, reference pool SOL/USDC.
   - **Test:** the "inflated pool reserves" block in [pitfalls.test.ts](../packages/core/test/risk/pitfalls.test.ts) shows that the MONERO/USDC pool is left out.
7. **Drained pool (live example, 2026-12-05).** The Democat/SOL (pumpswap) pool showed $66,589 of volume in the last hour, but by its composition only 0.000000002 SOL was left in it (total reserve $0.00015). The $1,000 floor was added after this example: if exit liquidity is below it, the score is at least 80 ("liquidity pulled", TR "likidite çekilmiş").
8. **Liquid staking SOL tokens added to the list (2026-12-05).**
   - **Added:** JitoSOL, bSOL, mSOL, JupSOL.
   - **Two-way check:**
     - the token info endpoint gave the symbol, the coin id and `gt_verified: true`;
     - `platforms.solana` in the `/coins/{id}` response showed the same mint.
   - **Coin ids:** `jito-staked-sol`, `blazestake-staked-sol`, `msol`, `jupiter-staked-sol`.
   - **Any new mint** must pass the same two-way check.
9. **Top pools are not sorted by liquidity (measured live, 2026-12-05).**
   - **Docs:** The default order (`h24_volume_usd_liquidity_desc`) combines liquidity (`reserve_in_usd`) and 24h volume. There is no option to sort by liquidity alone.
   - **Measurement** (Bonk, JUP, USDC; 15 pages each): every pool with 24h volume above zero comes before the pools with zero volume. Neither group is sorted by liquidity. The switch does not sit at a page boundary (rank 219 for Bonk, rank 244 for JUP; all 300 scanned USDC pools had volume), so it is a real ordering. It is measured, not documented.
   - **Consequence:** Large pools can sit on unscanned pages. For Bonk the first 10 pages gave about $214k of exit liquidity and 15 pages about $584k. On page 12 (rank 221) there is a Bonk/USDC pool with $220,719 of exit liquidity and zero 24h volume; the list did not end within 15 pages either. For JUP the first 10 pages already gave $1.14 million, so the score does not change.
   - **Caution:** The reserves of pools with zero volume can be stale or one-sided. For example a Bonk/USDT pool with a $98k reserve (rank 229) has only $126 on its USDT side.
   - **Decision (user, 2026-12-05): count active pools only, and scan until the active pools end.**
     - Only pools with 24h volume above `config.poolScan.inactiveMaxVolumeUsd` (0) count toward exit liquidity, and the reference pool is chosen among them.
     - The scan stops after the first page that lists an inactive pool, or at `config.poolScan.maxPages` (pro 20, keyless 3).
     - If the measured ordering ever broke (an active pool after an inactive one), that pool would be missed: exit liquidity would come out smaller, never larger, which is the safe direction.
     - Tests: the "dead pools with stale or one-sided reserves" block in [pitfalls.test.ts](../packages/core/test/risk/pitfalls.test.ts) and the pagination tests in [snapshot.test.ts](../packages/core/test/snapshot.test.ts).
   - **Live result (2026-12-05, pro, times include starting the CLI):**
     - **Bonk:** 11 pages (220 pools), stopped where the active pools ended. Exit liquidity $222,052, exact; a Bonk/USDC pool with a $256k reserve and zero volume was left out. Reference pool Bonk / SOL. Score 20 (low). About 10 s.
     - **JUP:** 13 pages (260 pools), stopped where the active pools ended. Exit liquidity $1,314,380, exact. Score 13 (low). About 11 s.
     - **USDC:** 20 pages (400 pools), stopped at the page budget. Exit liquidity at least $25.0 million, far above every threshold. Score 5 (low). About 14 s.
     - The oldest pool, and so the pool age, did not change for any of them.
10. **CoinGecko leaving the authority fields empty (live, 2026-12-05).**
   - **Observation:** At 13:21 `mint_authority` and `freeze_authority` came back `null` for NIGHT, while USDC, JUP, Bonk and Democat got `"yes"` / `"no"` at the same time.
   - **Fix:** The mint account is read from Solana RPC with `getAccountInfo` (`jsonParsed`).
   - **Response shape verified live:**
     - `value.owner` is the token program: `TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA` (SPL Token) or `TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb` (Token-2022);
     - `data.program` is the parser's name (`spl-token` / `spl-token-2022`);
     - `data.parsed.type` is `"mint"`;
     - a removed authority comes back `null`.
   - **Live examples:** NIGHT is SPL Token, Democat Token-2022; both have `null` authorities. USDC has both set.
   - **Rejected responses:** An account whose program is not recognised, or raw data in the `[data, "base64"]` form, is not read as a mint (`not_a_mint`). A missing or malformed authority field is not taken as "removed"; it is an error.
   - **Test:** the "CoinGecko leaves an authority empty" block in [pitfalls.test.ts](../packages/core/test/risk/pitfalls.test.ts) and [rpc.test.ts](../packages/core/test/solana/rpc.test.ts) (mock RPC).
11. **An address CoinGecko does not list: 404 everywhere (live, 2026-12-05).**
   - **Observation:** For `11111111111111111111111111111111` (the System Program) token info, token data, token pools, top holders and trades all answered `404 Not found`; the mint account read gave "not owned by the SPL Token or Token-2022 program". A real mint that no DEX pool holds is not indexed either, so it gets the same 404s: from CoinGecko alone, a token without pools and a wallet look the same.
   - **Before the fix:** every section came back unavailable and the report said "no data could be fetched; try again later", which is wrong for both cases.
   - **Fix:**
     - With `SOLANA_RPC_URL` set, `checkToken` reads the mint account first. No account (`value: null`) or an account that is not a token mint (a wallet, a program, a token account) throws `NotATokenError`; the API answers `422 not_a_token` and CoinGecko is not called. A rate limit or a network error leaves the question open and the check goes on.
     - A 404 from the token pools endpoint counts as "no pools" (`NO_POOLS`, high risk) only when the address is known to be a token: token info has it, or the mint account was read. Without that proof (no RPC, nothing listed) it stays unknown, because the address may be a wallet.
   - **Test:** the "CoinGecko answers 404 for an address it lists no pool for" block in [pitfalls.test.ts](../packages/core/test/risk/pitfalls.test.ts), and [check.test.ts](../packages/core/test/check.test.ts).
12. **Wallet scan: token prices and token accounts (2026-12-06).**
   - **Token price, verified live with the pro key:** the answer is `data.attributes.token_prices`, an object keyed by the mint **as written** (base58 is case-sensitive) with the USD price as a high-precision string. A mint GeckoTerminal does not know is simply missing from the object (the docs: "Addresses not found in GeckoTerminal will be ignored"); a batch of unknown mints only gives an empty object, not a 404. A price that is not a number, or is negative, is dropped (`parseTokenPrices`). A batch that fails leaves its tokens without a price.
   - **Token accounts:** `getTokenAccountsByOwner` gives `value[]`, one entry per token account: `account.data.program` (`spl-token` / `spl-token-2022`), `account.data.parsed.type` (`"account"`), `account.data.parsed.info.mint` and `account.data.parsed.info.tokenAmount.{amount, decimals}`. The raw `amount` (a string) is summed per mint with BigInt, so no balance loses precision. An entry the client cannot read fails the whole read (`wallet_unreadable`): a wallet is never shown with tokens silently missing. Verified live on mainnet-beta (2026-12-06): a wallet with 30 token accounts (23 SPL Token, 7 Token-2022) was read and scanned end to end, and an address with no account at all answered with an empty list for both programs. The RPC endpoint used in development answered HTTP 429 after about a dozen `getTokenAccountsByOwner` calls within a minute; a scan that meets it reports `wallet_unreadable` ("try again in a moment"), so a deployment that expects many scans needs an RPC plan with room for them.
   - **Test:** [token-accounts.test.ts](../packages/core/test/solana/token-accounts.test.ts) and [scan.test.ts](../packages/core/test/wallet/scan.test.ts) (mock RPC and CoinGecko).

## For later

| Purpose | Endpoint | Plan | Note |
| - | - | - | - |
| Trades by time range | `GET /onchain/networks/solana/tokens/{address}/trades` (range) | Not reviewed | [token-trades-contract-address-range](https://docs.coingecko.com/reference/token-trades-contract-address-range). To widen the 300-trade window on high-volume tokens. |

Considered for the wallet scan and not used:
- `GET /onchain/networks/solana/tokens/multi/{addresses}` returns token data in bulk, but a check also needs token info, the pools and the holders of each token, so the scan runs the full check per token instead.
- `GET /wallets/{address}/balances`: Solana RPC gives the token accounts directly, without spending the CoinGecko budget.
