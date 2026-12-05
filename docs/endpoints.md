# CoinGecko endpoint haritası (Solana)

Her risk sinyalinin hangi CoinGecko endpoint'inden, hangi alandan ve hangi kuraldan geldiğini gösterir.

- **Kaynak:** docs.coingecko.com endpoint sayfaları (OpenAPI şemaları) ve docs MCP aramaları (`https://docs.coingecko.com/mcp`, araç adı `search_coingecko_api`). Doğrulama tarihi: 2026-12-05. "Canlı doğrulandı" yazan maddeler pro anahtarla gerçek yanıtlar karşılaştırılarak kontrol edildi.
- **Taban adresler (pro):** onchain için `https://pro-api.coingecko.com/api/v3/onchain`, coin endpoint'leri için `https://pro-api.coingecko.com/api/v3`. Kimlik doğrulama `x-cg-pro-api-key` başlığıyla yapılır (query string kullanılmaz, anahtar URL'ye ve loglara düşmesin).
- **Network id:** `solana`.
- **Koddaki tek kaynak:** [packages/core/src/coingecko/endpoints.ts](../packages/core/src/coingecko/endpoints.ts). Kural ağırlıkları ve eşikleri: [packages/core/src/risk/config.ts](../packages/core/src/risk/config.ts).
- **Plan sütunu:** "Tümü" = tüm ücretli planlar (Basic dahil). "Analyst+" = Analyst, Lite, Pro, Enterprise ([endpoint overview](https://docs.coingecko.com/reference/endpoint-overview)).

## Kullanılan endpoint'ler

| Kısa ad | Endpoint | Plan | Dokümantasyon |
| - | - | - | - |
| Token info | `GET /onchain/networks/solana/tokens/{address}/info` | Tümü | [token-info-contract-address](https://docs.coingecko.com/reference/token-info-contract-address) |
| Token data | `GET /onchain/networks/solana/tokens/{address}` | Tümü | [token-data-contract-address](https://docs.coingecko.com/reference/token-data-contract-address) |
| Top pools | `GET /onchain/networks/solana/tokens/{address}/pools?include_gt_community_data=true&page=N` | Tümü (10. sayfadan sonrası Analyst+) | [top-pools-contract-address](https://docs.coingecko.com/reference/top-pools-contract-address) |
| Pools multi | `GET /onchain/networks/solana/pools/multi/{addr1,addr2,...}?include_composition=true` | Tümü (çağrı başına 30 adres, Analyst+ 50) | [pools-addresses](https://docs.coingecko.com/reference/pools-addresses) |
| Top holders | `GET /onchain/networks/solana/tokens/{address}/top_holders?holders=10` | Analyst+ | [top-token-holders-token-address](https://docs.coingecko.com/reference/top-token-holders-token-address) |
| Token trades | `GET /onchain/networks/solana/tokens/{address}/trades?trading_period=1d` | Analyst+ | [token-trades-contract-address](https://docs.coingecko.com/reference/token-trades-contract-address) |
| Coin data | `GET /coins/{coingecko_coin_id}?localization=false&tickers=false&market_data=false&sparkline=false` | Tümü, Demo ve anahtarsız dahil | [coins-id](https://docs.coingecko.com/reference/coins-id) |

**Top pools sayfalama:** Sayfa başına 20 havuz döner. Yaşa göre sıralama seçeneği yok (sadece `h24_volume_usd_liquidity_desc`, `h24_tx_count_desc`, `h24_volume_usd_desc`). Bu yüzden "en eski havuz" için sayfalar sırayla gezilir: kısa bir sayfa gelince liste bitmiş sayılır, en fazla 10 sayfa (200 havuz) taranır. Anahtarsız modda bu sınır 3 sayfadır (60 havuz, Not 3). Sonraki bir sayfa hata verirse önceki sayfalar korunur ve tarama "eksik" olarak işaretlenir.

**Pools multi (composition):** Sadece karşı tarafı güvenilir bir quote token olan havuzlar için çağrılır (bkz. Çıkış likiditesi). En fazla 100 havuz sorulur. Çağrı başına adres sınırı pro modda 50, anahtarsız modda 30'dur; bu sınırlar dokümandan alındı. Sonraki bir çağrı hata verirse önceki çağrıların sonuçları korunur ve sorgu "eksik" olarak işaretlenir. Bu endpoint'ten **sadece dört composition alanı** okunur: `base_token_liquidity_usd`, `quote_token_liquidity_usd` ve bakiyeler. Buradaki `transactions` ve `price_change_percentage` base token'ın gözündendir, bu yüzden kullanılmaz (Not 5).

**Coin data** yalnızca token CoinGecko'da listeliyse (`coingecko_coin_id` dolu) ve mint veya freeze authority açıksa çağrılır. Başka durumlarda `skipped` olur.

**Çağrı sayısı:** Bir tarama pro modda en fazla 17, anahtarsız modda en fazla 8 çağrı yapar.
- **Pro mod:** 5 paralel çağrı, 9 ek havuz sayfası, 2 composition çağrısı, 1 coin data.
- **Anahtarsız mod:** 3 paralel çağrı, 2 ek havuz sayfası, 2 composition çağrısı, 1 coin data. Top holders ve trades bu modda çağrılmaz.
- **Az havuzu olan yeni bir token:** yaklaşık 6 çağrı.

Aynı istek 60 sn önbellekte tutulur.

## Sinyal → endpoint → alan → kural

| Sinyal | Kural (`config.rules`) | Endpoint | Kullanılan alan(lar) | Plan | Uyarı ve ele alınışı |
| - | - | - | - | - | - |
| Çıkış likiditesi (USD) | `exitLiquidity` | Top pools (tüm taranan sayfalar) + Pools multi (`include_composition=true`) | `relationships.base_token` / `quote_token`; karşı tarafın `base_token_liquidity_usd` veya `quote_token_liquidity_usd` değeri | Tümü | **Çıkış likiditesi**, havuzlarda token'ın karşısında duran güvenilir token'ların toplam dolar değeridir; token satılarak havuzlardan en fazla bu kadarı alınabilir.<br>• **Sayılan havuzlar:** sadece karşı token'ı `config.exitLiquidity.trustedQuoteTokens` listesinde olanlar. Liste SOL, USDC, USDT ve likit stake SOL türevleridir (JitoSOL, bSOL, mSOL, JupSOL); sembolle değil mint adresiyle eşleşir.<br>• **Sayılan taraf:** sadece karşı taraf. Token'ın kendi tarafı sayılmaz.<br>• **`reserve_in_usd` kullanılmaz:** iki tarafı birden sayar ve şişirilmiş bir eş fiyatıyla şişer (Not 6).<br>• **Sayılmayan havuzlar** raporda listelenir (`POOLS_NOT_COUNTED`).<br>• **Eksik composition:** bir havuzun composition'ı yoksa o havuz sayılmaz ve toplam alt sınır olur (`EXIT_LIQUIDITY_PARTIAL`). Hiçbirinin yoksa sonuç "bilinmiyor" olur; tahmin yapılmaz.<br>• **Güvenilir eşli havuz yoksa** ölçüm 0'dır.<br>• **Referans havuz** = çıkış likiditesi en yüksek havuz.<br>• **Tabanlar** (`exitFloors`):<br>&nbsp;&nbsp;– 1.000 $'ın altı en az 80 puan. Gerekçe `LIQUIDITY_PULLED` ("likidite çekilmiş"); bu puan "çok yüksek risk" (critical) bandına düşer.<br>&nbsp;&nbsp;– 10.000 $'ın altı en az 50 puan (`LOW_EXIT_LIQUIDITY`).<br>&nbsp;&nbsp;– Güvenilir eşli havuz hiç yoksa taban yine 80'dir, ama gerekçe `NO_TRUSTED_EXIT` ("güvenilir çıkış yok") olur, çünkü ortada çekilmiş bir likidite görülmedi.<br>&nbsp;&nbsp;– Çıkış likiditesi bilinmiyorsa aralığın üst sınırı 80'e çıkar. |
| Havuz yaşı | `poolAge` | Top pools (tüm taranan sayfalar) | `pool_created_at` | Tümü | Taranan **tüm** havuzlar arasındaki en eski tarih kullanılır, çıkış likiditesine sayılmayanlar dahil. Token'ı içeren bir havuz token'dan eski olamayacağı için bu güvenli bir alt sınırdır. Hiçbirinde tarih yoksa "bilinmiyor" denir. Her zaman **alt sınırdır**: tarama eksik olabilir (200 havuz sınırı) ve eski havuzlarda alan gerçek tarihten yeni olabilir (Orca SOL/USDC `2026-05-01` dönüyor). Raporda "en az N gün" olarak gösterilir.<br>• **Yaş tabanı** (`poolAge.ageFloors`, gerekçe `VERY_NEW_TOKEN` = "çok yeni token"): 1 günden genç token en az 50 puan, 7 günden genç token en az 30 puan alır.<br>• Yaş bilinmiyorsa aralığın üst sınırı 50'ye çıkar.<br>• Yaş bir alt sınır olduğu için eksik bir tarama tabanı ancak fazladan uygulatabilir, bu da güvenli yöndür. |
| Mint authority | `mintAuthority` | Token info + Coin data | `mint_authority` (`"yes"` / `"no"` / `null`), `coingecko_coin_id`, `gt_verified`, `categories` | Tümü | `null` = bilinmiyor. Açık authority, **ihraççı kontrollü** bir token'da "bilgi" olarak gösterilir, risk sayılmaz. İhraççı kontrollü sayılmak için iki şart gerekir: CoinGecko kategorisi ihraççı tipinde olmalı (stablecoin, wrapped, bridged, tokenized; desenler config'de, elle token listesi yok) ve token `gt_verified` olmalı. Meme kategorisi muafiyeti iptal eder. Listelenmiş ve doğrulanmış olmak tek başına yetmez. Kategori sorgusu başarısız olursa risk olarak kalır (`ISSUER_STATUS_UNKNOWN`). |
| Freeze authority | `freezeAuthority` | Token info + Coin data | `freeze_authority` ve yukarıdakiler | Tümü | Mint authority ile aynı mantık. USDC'de iki authority de "bilgi" çıkar (kategori: Stablecoins). |
| Sahip yoğunlaşması (ilk 10) | `holderConcentration` | Token info, yoksa Top holders | `holders.distribution_percentage.top_10`; yedek olarak `top_holders` içindeki `holders[].percentage` toplamı | Tümü / Analyst+ | **Beta**. `label` alanı kullanılmaz: USDC'nin ilk 10 sahibinin hepsinde `null` geldi. Borsa ve LP ayrımı yapılamadığı için raporda her zaman "ilk 10 sahip borsa veya havuz cüzdanı olabilir" notu bulunur. İki kaynağın toplamı USDC'de birebir aynı çıktı (37,4129). |
| Satış baskısı (son işlemler, USD) | `sellPressureTrades` | Token trades | `from_token_address`, `to_token_address`, `volume_in_usd`, `block_timestamp`, `is_anomalous` | Analyst+ | **`kind` kullanılmaz**: havuzun base token'ına göredir (canlı doğrulandı). Yön adreslerden bulunur: `to` = token ise alım, `from` = token ise satış. `is_anomalous` işlemler atlanır. Sayfa en fazla 300 işlem döner; yoğun token'larda bu birkaç saniye ile birkaç dakikayı kapsar. Kapsanan zaman aralığı raporda her zaman gösterilir (`TRADES_WINDOW`).<br>• **Kısa pencere** (`shortWindow`, 1 saatten kısa): Son işlemler sadece destekleyici olur ve ağırlıkları 5'ten 1'e iner. Bu durumda ana kaynak güvenilir eşli havuzların 24 saatlik sayılarıdır (`sellPressurePools`, ağırlık 5). Not kodu `TRADES_SUPPORTING_ONLY`.<br>• Tam 1 saatlik pencere kısa sayılmaz.<br>• Pencere bilinmiyorsa (ör. anahtarsız mod) ağırlık 5 kalır ve belirsizlik olarak sayılır. |
| Satış baskısı (24s işlem sayıları) | `sellPressurePools` | Top pools | `transactions.h24.buys/sells`, `relationships.base_token` | Tümü | Sadece güvenilir quote ile eşleşen havuzlar toplanır, çünkü wash trading havuzlarının işlemleri sahtedir. **Bakış açısı endpoint'e göre değişir (canlı doğrulandı, Not 5):** token pools endpoint'i sayıları **sorgulanan token'ın** gözünden verir, bu yüzden ters çevrilmez. Pools multi ve pool endpoint'leri ise base token'ın gözünden verir; onlardan gelen sayı, token quote tarafındaysa ters çevrilir (`toTokenPerspective`). Pencere: 24 saat. |
| 24s hacim / çıkış likiditesi oranı | `volumeToLiquidity` | Top pools + Pools multi | Sayılan havuzların `volume_usd.h24` toplamı ÷ aynı havuzların çıkış likiditesi | Tümü | Pay ve payda aynı havuz kümesinden gelir. Çok yüksek oran wash trading'e, çok düşük oran ölü piyasaya işaret eder. Çıkış likiditesi 0 ise "uygulanamaz" olur. |
| Fiyat değişimi (24s) | `priceChange24h` | Top pools | `price_change_percentage.h24` | Tümü | Token pools endpoint'inde bu değer **sorgulanan token'ın** fiyat değişimidir (canlı doğrulandı). Değer **referans havuzdan** (çıkış likiditesi en yüksek havuz) okunur. |
| CoinGecko güven skoru | `gtScore` | Token info | `gt_score` | Tümü | [GT Score nasıl hesaplanır](https://support.coingecko.com/hc/en-us/articles/38381394237593-What-is-GT-Score-How-is-GT-Score-calculated). |
| Topluluk raporları *(ek, düşük ağırlık)* | `communityReports` | Top pools (`include_gt_community_data=true`) | `community_sus_report` | Tümü | Raporlar havuz hakkındadır. Sadece güvenilir quote ile eşleşen ve token'ın base olduğu havuzlar dikkate alınır; böyle havuz yoksa "uygulanamaz" olur. |
| GT skor detayı *(ek, düşük ağırlık)* | `gtScoreDetails` | Token info | `gt_score_details.{pool,transaction,creation,info,holders}` | Tümü | USDC'de `creation=0` geliyor, bu yüzden ağırlığı düşük tutuluyor. |

Ek sinyallerin ağırlığı `config.maxExtraWeight` değerini aşamaz; bu bir testle korunuyor.

## Kaldırılan sinyaller

| Sinyal | Neden kaldırıldı |
| - | - |
| Kilitli likidite (`lockedLiquidity`, `locked_liquidity_percentage`) | Alan günde bir güncelleniyor ve test edilen token'ların Solana CLMM havuzlarında hep 0 döndü; bu yüzden güvenilir bir ayrım yapmıyor, sağlıklı token'ları da riskli gösteriyordu. |
| Honeypot (`honeypot`, `is_honeypot`) | Test edilen 5 Solana token'ının hepsinde boş döndü. Artık ne skora ne de belirsizlik aralığına katılıyor. |
| Hacim/rezerv mantık kontrolü (`poolSanity`) | Wash trading yapılan havuzlar hacim de ürettiği için bu kontrol onları ayıramadı (Not 6). Yerini çıkış likiditesi aldı. |

## Notlar

1. **Meşru token'larda authority açık olabilir.** USDC'nin mint ve freeze authority'si açık. Çözüm, Mint authority satırında anlatılan ihraççı kontrolü.
2. **Sayısal alanlar string olarak gelir** (ör. `"292447714.0188..."`). Ham haliyle saklanır, sayıya dönüşüm motorda (`toNumber`) yapılır; okunamayan değer "bilinmiyor" olur, tahmin edilmez.
3. **Anahtarsız (sınırlı) mod:** `COINGECKO_API_KEY` boşsa onchain için `https://api.geckoterminal.com/api/v2`, coin data için `https://api.coingecko.com/api/v3` kullanılır. Analyst+ endpoint'leri **hiç çağrılmaz** ve `requires_api_key` olarak raporlanır. Değerlendirme çıktısında `limitedMode.active = true` olur ve eksik kaynaklar `unavailableSources` içinde listelenir. Bu durum arayüzde ve raporda "sınırlı mod" olarak açıkça gösterilmelidir.
   - **Hız sınırı (canlı ölçüldü, 2026-12-05):** Dokümanda bir sayı yok. Sınır IP başınadır ve hatalı istekler de sayılır. Ölçüm sonuçları:
     - 2-3 isteklik bir patlamadan sonra istekler `429` ve `Retry-After: 0` ile reddedildi.
     - 70 sn bekledikten sonra 12 sn arayla gönderilen 6 istek sorunsuz geçti.
     - 6 sn arayla gönderilen 10 istekten 4'ü reddedildi; kararlı durumda yaklaşık 13 sn'de bir istek geçti.
   - **İstemcinin davranışı:**
     - Anahtarsız modda istekler 15 sn arayla, eşit aralıklarla gönderilir (`KEYLESS_RATE_LIMIT_PER_MINUTE` = 4). `COINGECKO_RATE_LIMIT_PER_MIN` bu hızı yükseltemez.
     - `Retry-After` 0 ya da geçersizse 60 sn beklenir ve istek bir kez tekrarlanır.
     - Havuz taraması 3 sayfayla sınırlıdır. Bir tarama en fazla 8 çağrı yapar ve yaklaşık 2 dakika sürer. Liste 3 sayfada bitmezse tarama "eksik" işaretlenir ve havuz yaşı alt sınır olur.
4. **Hata kodları** ([errors-and-rate-limits](https://docs.coingecko.com/docs/errors-and-rate-limits)): `10005` plan kısıtı, `10002` anahtar eksik, `10010` pro anahtar yanlış köke gönderilmiş. 429 yanıtında `Retry-After` başlığına uyulur ve istek bir kez tekrarlanır. Başlık 0 ya da geçersizse pro modda 2 sn, anahtarsız modda 60 sn beklenir.
5. **Havuz sayıları ve fiyat değişiminde bakış açısı (canlı doğrulandı, 2026-12-05).** Aynı anda iki endpoint karşılaştırıldı:
   - **USDC'nin quote olduğu havuzlar:** Token pools endpoint'indeki `buys` / `sells`, pools multi'dekinin tam tersi. Örneğin STELLAR/USDC havuzu token pools'ta 32/256, pools multi'de 256/32 döndü.
   - **Havuzun kendi işlemleri:** STELLAR/USDC'nin son 24 saatlik işlemlerinde `kind` buy=260, sell=32 çıktı. Bu, pools multi'deki sayıların base token'a göre olduğunu gösteriyor.
   - **Fiyat değişimi:** SOL/USDC havuzunda token pools endpoint'i -0,01% (USDC'nin değişimi), pools multi ise -13,875% (SOL'un değişimi) verdi.
   - **JUP'un base olduğu havuzlar:** İki endpoint birebir aynı değerleri verdi.
6. **Wash trading yapılan şişirilmiş havuzlar: çıkış likiditesiyle çözüldü (2026-12-05).**
   - **Eski sorun:** Hacim/rezerv mantık kontrolü kullanılıyordu. MONERO/USDC gibi sahte havuzlar yaklaşık 1 milyon $ hacim de ürettiği için kontrolü geçtiler. USDC'nin referans havuzu MONERO/USDC oldu.
   - **Composition kanıtı:** `include_composition=true` ile canlı ölçüldü:
     - MONERO/USDC havuzunun 8,1 milyar $'lık "rezervinin" sadece yaklaşık 120 $'ı USDC.
     - SOL/USDC havuzunda 12,56 milyon $ SOL ve 1,16 milyon $ USDC var.
     - Şişirilen hep eş token'ın tarafıdır. Güvenilir bir token'ın (SOL, USDC, USDT) tarafı gerçek para gerektirir, bu yüzden şişirilemez.
   - **Çözüm:** Bkz. Çıkış likiditesi satırı.
   - **Canlı sonuç (USDC):** 200 havuzun 4'ü güvenilir eşli. Çıkış likiditesi 23,0 milyon $, referans havuz SOL/USDC.
   - **Test:** [pitfalls.test.ts](../packages/core/test/risk/pitfalls.test.ts) içindeki "inflated pool reserves" bloğu MONERO/USDC havuzunun elendiğini gösterir.
7. **Boşaltılmış havuz (canlı örnek, 2026-12-05).** Democat/SOL (pumpswap) havuzu son 1 saatte 66.589 $ hacim gösterdi, ama composition'a göre havuzda 0,000000002 SOL kalmıştı (toplam rezerv 0,00015 $). Bu örnek üzerine 1.000 $ tabanı eklendi: çıkış likiditesi bunun altındaysa skor en az 80 olur ("likidite çekilmiş").
8. **Likit stake SOL türevleri listeye eklendi (2026-12-05).**
   - **Eklenenler:** JitoSOL, bSOL, mSOL, JupSOL.
   - **İki yönlü doğrulama:**
     - token info endpoint'i sembolü, coin id'yi ve `gt_verified: true` değerini verdi;
     - `/coins/{id}` yanıtındaki `platforms.solana` aynı mint'i gösterdi.
   - **Coin id'ler:** `jito-staked-sol`, `blazestake-staked-sol`, `msol`, `jupiter-staked-sol`.
   - **Yeni mint eklenecekse** aynı iki yönlü kontrol yapılmalıdır.

## İleride kullanılacak (cüzdan taraması)

| Amaç | Endpoint | Plan | Not |
| - | - | - | - |
| Cüzdandaki token'ları toplu tarama | `GET /onchain/networks/solana/tokens/multi/{addresses}` | Tümü (50 adres/çağrı Analyst+) | Token data alanlarını toplu verir. Token info için toplu endpoint yok; mint, freeze ve holders için her token ayrı çağrı gerektirir (rate limit planlaması gerekecek). |
| Cüzdan bakiyeleri | `GET /wallets/{address}/balances` | Analyst+ | Solana RPC'ye alternatif olabilir; değerlendirilecek. |
| Zaman aralığına göre işlemler | `GET /onchain/networks/solana/tokens/{address}/trades` (range) | İncelenmedi | [token-trades-contract-address-range](https://docs.coingecko.com/reference/token-trades-contract-address-range). Yüksek hacimli token'larda 300 işlemlik pencereyi genişletmek için. |
