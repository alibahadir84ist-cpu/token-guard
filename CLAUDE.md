# Token Guard

"Long Tail" hackathon projesi (CoinGecko API x Superteam, Solana). Son teslim: **15 Aralık 2026**.

Token Guard, Solana token'ları için bir güvenlik asistanıdır. Kullanıcı bir Solana token adresi girer. Uygulama CoinGecko API'den on-chain verileri çeker, 0-100 arası açıklanabilir bir risk skoru hesaplar ve sade bir Türkçe veya İngilizce rapor verir. Hedef kullanıcı, kriptoya yeni başlamış ve bir token almadan önce "bu güvenli mi?" diye soran kişidir.

## Dil

- Kullanıcıya yapılan açıklamalar **Türkçe**.
- Kod, kod yorumları, commit mesajları ve tanımlayıcılar **İngilizce**.

## Parçalar (Telegram botu yok)

1. **packages/core**: CoinGecko istemcisi, risk motoru ve rapor üretici. Bu paketi API sunucusu kullanır.
2. **apps/api**: Küçük bir Express sunucusu. Web sayfası adresi buraya gönderir, sunucu core'u çağırır. CoinGecko anahtarı **sadece burada** bulunur.
3. **apps/web**: Vite + React ile basit web sayfası. İçinde adres kutusu, rapor kartı ve TR/EN seçimi olacak. Ayrıca Solana cüzdanı bağlanacak (`@solana/wallet-adapter`, Wallet Standard; Phantom, Solflare, Jupiter) ve cüzdandaki tüm SPL token'lar tek seferde taranacak. Web sayfası CoinGecko'ya **asla doğrudan** gitmez.

## Klasör yapısı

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
├─ packages/core/
│  ├─ src/coingecko/            # client (cache, rate limit, onchain + core roots), endpoints, snapshot, raw types
│  ├─ src/risk/config.ts        # THE single file for rule weights, thresholds, floors, bands
│  ├─ src/risk/facts.ts         # raw sections -> normalized facts (exit liquidity, perspective, trade flow, issuer)
│  ├─ src/risk/rules.ts         # one deterministic rule per config entry -> Finding (sources, threshold, notes)
│  ├─ src/risk/score.ts         # findings -> score, band, confidence, min-max range, floors
│  ├─ src/risk/engine.ts        # assessToken(snapshot) -> RiskAssessment
│  ├─ src/solana/address.ts     # base58 address validation
│  ├─ src/env.ts                # loads <repo root>/.env, builds the client
│  ├─ src/attribution.ts        # "Data provided by CoinGecko" + link
│  ├─ src/report/glossary.ts    # ALL user-facing TR/EN wording (bands, rules, unknown reasons, lines)
│  ├─ src/report/format.ts      # Intl number/time formats per language; lower bounds rounded down
│  ├─ src/report/report.ts      # buildReport(assessment, lang) -> TokenReport; renderReportText()
│  ├─ scripts/fetch-raw.ts      # prints raw CoinGecko data for one token
│  ├─ scripts/assess.ts         # runs the risk engine on tokens, prints findings + comparison table
│  ├─ scripts/report.ts         # prints TR/EN reports, live or from saved `assess --json` output
│  └─ test/                     # test/risk/pitfalls.test.ts = one block per known data pitfall; test/report/
├─ apps/api/                    # Express: src/app.ts (createApp), src/server.ts, test/
└─ apps/web/                    # Vite + React: index.html, src/, test/
```

## Komutlar (repo kökünden)

| Komut | Ne yapar |
| - | - |
| `npm test` | Tüm workspace testleri (Vitest) |
| `npm run lint` | ESLint |
| `npm run typecheck` | Her workspace'te `tsc --noEmit` |
| `npm run check` | Sırayla lint, typecheck ve test |
| `npm run fetch:raw -- <adres> [--json]` | Bir token'ın ham CoinGecko verisini yazdırır |
| `npm run assess -- <adres...> [--json] [--max-pages=N]` | Risk motorunu çalıştırır: bulgular, kaynaklar, eşikler, karşılaştırma tablosu |
| `npm run report -- <adres...> [--lang=tr] [--details]` | Türkçe ve İngilizce raporu yazdırır (`--lang` ile tek dil) |
| `npm run report -- --from=<dosya.json>` | Kayıtlı `assess --json` çıktısından raporu API'ye gitmeden yazdırır |
| `npm run dev -w @token-guard/api` | API'yi başlatır (port 8787) |
| `npm run dev -w @token-guard/web` | Web'i başlatır (`/api` isteklerini 8787'ye yönlendirir) |

## Kurallar (zorunlu)

### Risk skoru
- Skor tamamen **kurala dayalı ve deterministiktir**. Her kuralın ağırlığı ve eşiği **tek bir config dosyasında** durur.
- Raporda her madde, hangi veriden (endpoint + alan) ve hangi kuraldan geldiğini gösterir. **Rakam uydurulmaz.**
- Veri yoksa "**bilinmiyor**" denir ve skor bunu belirsizlik olarak gösterir. **Asla tahmin edilmez.** Core'da her bölüm `SectionResult` olarak döner (`ok` veya `unavailable` + sebep); bu yapı korunmalı.
- Skor = veri olan kuralların ağırlıklı ortalaması. Yanında güven (verisi olan ağırlık payı) ve min-max aralığı verilir. Bilinmeyen kurallar aralığın üst sınırını yükseltir; eksik veri bir token'ı **asla daha güvenli göstermez**.
- Kural kodunda ayar sayısı bulunmaz. Ağırlık, eşik ve taban skorların hepsi `packages/core/src/risk/config.ts` içindedir.
- **Ek sinyaller** (topluluk raporları, GT skor detayı) config'de `extra: true` olarak işaretlenir. Ağırlıkları `maxExtraWeight` değerini aşamaz ve her birinin testi vardır. Kilitli likidite ve honeypot sinyalleri kaldırıldı; nedenleri [docs/endpoints.md](docs/endpoints.md) içindeki "Kaldırılan sinyaller" bölümünde.
- **Likidite = çıkış likiditesi.**
  - Sayılan havuzlar: sadece karşı token'ı config'deki güvenilir quote listesinde olanlar. Liste `exitLiquidity.trustedQuoteTokens` (SOL, USDC, USDT, JitoSOL, bSOL, mSOL, JupSOL) ve mint adresiyle eşleşir.
  - Sayılan taraf: sadece karşı token'ın tarafı (pools/multi `include_composition=true`). Token'ın kendi tarafı ve `reserve_in_usd` sayılmaz.
  - Referans havuz: çıkış likiditesi en yüksek havuz.
  - Listeye eklenecek her mint iki yönlü doğrulanır: token info (sembol, coin id, `gt_verified`) ve `/coins/{id}` içindeki `platforms.solana`.
- **Çıkış likiditesi tabanları** (`exitLiquidity.exitFloors`):
  - 1.000 $'ın altı en az 80 puan (`LIQUIDITY_PULLED`, "likidite çekilmiş", "çok yüksek risk").
  - 10.000 $'ın altı en az 50 puan.
  - Güvenilir eşli havuz hiç yoksa taban aynıdır, gerekçe `NO_TRUSTED_EXIT` olur.
- **Satış baskısı:** Son işlemlerin penceresi 1 saatten kısaysa (`sellPressureTrades.shortWindow`) ana kaynak havuzların 24 saatlik sayılarıdır. Son işlemler sadece destekleyicidir (ağırlık 1). Pencere süresi raporda her zaman gösterilir.
- **Yaş tabanı:** 1 günden genç token en az 50 puan, 7 günden genç token en az 30 puan alır (`poolAge.ageFloors`). Gerekçe kodu `VERY_NEW_TOKEN` ("çok yeni token"). Her taban bir gerekçe koduyla raporlanır (`floorsApplied[].reason`).

### LLM özeti (isteğe bağlı)
- `ANTHROPIC_API_KEY` tanımlıysa LLM rapor metnini daha doğal yazar, ama **sadece motorun verdiği rakamları** kullanır.
- Tanımlı değilse şablon tabanlı rapor kullanılır. Uygulama LLM olmadan **tam çalışır**.

### Anahtarlar ve güvenlik (anahtar sızarsa hackathon'dan elenir)
- Anahtarlar **sadece `.env`** dosyasında durur. `.env` `.gitignore`'dadır. Repoda yalnızca sahte değerli `.env.example` bulunur.
- Hiçbir anahtar **koda, loga, teste, commit'e veya sohbete** yazılmaz. Testlerde sadece açıkça sahte değerler (`CG-test-not-a-real-key...`) kullanılır.
- `.env` içeriği okunmaz ve yazdırılmaz. Gerekirse sadece değişken **adları** kontrol edilir.
- İstemci anahtarı ES private field'da (`#apiKey`) tutar, sadece başlıkta gönderir ve hata mesajlarında maskeler. Bu davranışın testleri var, kaldırılmamalı.

### CoinGecko API
- Paid (Analyst) anahtar kullanılır. Taban adres `https://pro-api.coingecko.com/api/v3` (onchain için `/onchain` eklenir), başlık `x-cg-pro-api-key` (docs'tan doğrulandı). Query string ile kimlik doğrulama **kullanılmaz**.
- İstekler önbelleğe alınır: aynı istek **60 sn** saklanır, eşzamanlı aynı istekler tek isteğe birleştirilir.
- Rate limit'e uyulur: istemci tarafında `COINGECKO_RATE_LIMIT_PER_MIN` (varsayılan 30). 429 alınırsa `Retry-After` beklenir ve bir kez tekrar denenir. Başlık 0 ya da geçersizse pro modda 2 sn, anahtarsız modda 60 sn beklenir.
- Endpoint veya alan **tahmin edilmez**. Yeni bir alan gerekiyorsa önce dokümantasyondan doğrulanır: endpoint sayfasının sonuna `.md` eklenerek fetch edilir (ör. `https://docs.coingecko.com/reference/token-info-contract-address.md`) veya docs MCP aranır (`https://docs.coingecko.com/mcp`, araç adı **`search_coingecko_api`**). Sonra [docs/endpoints.md](docs/endpoints.md) güncellenir.
- **Anahtarsız geliştirme modu = "sınırlı mod":** `COINGECKO_API_KEY` boşsa istemci onchain için `https://api.geckoterminal.com/api/v2`, coin data için `https://api.coingecko.com/api/v3` adresini kullanır. Analyst+ endpoint'ler bu modda çağrılmaz, `requires_api_key` olarak raporlanır. Bu mod **asla sessizce devreye girmez**: script'ler ve API sunucusu açılışta uyarır, `RiskAssessment.limitedMode.active` true olur. Herkese açık API'nin IP başına sınırı ölçüldü: istekler dakikada 4'e (15 sn arayla) yavaşlatılır ve havuz taraması 3 sayfayla sınırlıdır ([docs/endpoints.md](docs/endpoints.md), Not 3). **Arayüz ve rapor bunu "sınırlı mod" olarak açıkça göstermek zorundadır** (sonraki aşamaların gereksinimi).
- **Havuz sayılarının bakış açısı:** Token pools endpoint'i `transactions` ve `price_change_percentage` değerlerini sorgulanan token için verir. Pools multi ve pool endpoint'leri ise base token için verir. Bu bilgi `EndpointSpec.poolFiguresPerspective` içinde tutulur; çevirme işlemi buna göre yapılır.

### Kullanıcıya gösterilen her çıktı
- CoinGecko verisi gösterilen **her yerde** kaynak gösterimi olur: "**Data provided by CoinGecko**" + `https://www.coingecko.com` linki ([attribution guide](https://brand.coingecko.com/resources/attribution-guide)).
- Raporlarda kısa bir uyarı satırı bulunur: bu bir güvenlik aracıdır, **yatırım tavsiyesi değildir**.

### Rapor (`src/report/`)
- Şablon tabanlıdır ve sadece `RiskAssessment` içindeki rakamları kullanır. Rapor yapısal bir `TokenReport` döndürür; web arayüzü ve ileride eklenecek LLM katmanı bunu kullanır.
- Raporun bölümleri:
  - en üstte tek cümlelik karar (bant + skor + tetiklenen tabanların gerekçeleri),
  - skor satırı (güven, aralık),
  - sınırlı mod uyarısı (sadece aktifken),
  - bilinmeyenler,
  - en fazla 3 risk (önce tetiklenen tabanlar, sonra puan; liste doldurulmaz; sadece destekleyici son işlemler sıralamaya girmez),
  - satış baskısı bloğu (işlem penceresi her zaman görünür),
  - bilgi satırları,
  - kaynak gösterimi ve uyarı satırı.
- Her maddede kaynak (endpoint + alanlar), kural ve eşleşen eşik bulunur. Eşik, `Finding.step` alanından okuyucunun dilinde yazılır.
- Kullanıcıya giden bütün metin `glossary.ts` içindedir. Türkçe kalıplarda sayıya ek getirilmez ("Etiket: değer").
- Alt sınırlar (yaş, dolar, süre) aşağı yuvarlanır. Taşınmayan bir rakam "bilinmiyor" yazılır.

### Çalışma şekli
- Küçük ve çalışan adımlarla ilerlenir. Her aşamanın sonunda `npm run check` çalıştırılır, yapılanlar 2-3 cümleyle özetlenir ve **durulur**. Kullanıcı onaylamadan sonraki aşamaya geçilmez.
- Builder Kit örneklerinden fikir alınabilir, ama kopyalayıp yeniden boyamak yasaktır (jüri bunu reddediyor).
- Commit sadece kullanıcı isterse yapılır.

## Teknik notlar

- Node ≥ 22, ESM (`"type": "module"`), TS `moduleResolution: bundler`. TS dosyaları `tsx` ile çalışır. Core, `exports` alanı üzerinden TS kaynağını doğrudan dışa verir (build adımı yok).
- **TypeScript 6:** `types` varsayılanı artık `[]`. Her paketin tsconfig'inde gerekli tipler açıkça yazılır (`node`, `vite/client`).
- **Vitest 5:** Kökteki `test.projects` her workspace'i ayrı proje olarak çalıştırır; proje adı `package.json`'daki `name` alanından gelir. Web testleri jsdom yerine `react-dom/server` ile yazılır.
- **ESLint 10:** flat config. `typescript-eslint` recommended, web için `reactHooks.configs.flat.recommended` kullanılır.
- Sayısal CoinGecko alanları yüksek hassasiyetli **string** olarak gelir; ham haliyle saklanır, dönüşüm motorda yapılır.
- Bilinen veri tuzakları [docs/endpoints.md](docs/endpoints.md) içindeki "Uyarı ve ele alınışı" sütununda listelenir:
  - şişirilmiş havuz rezervleri (wash trading; çıkış likiditesiyle elenir),
  - `pool_created_at` güvenilirliği,
  - USDC'de authority'lerin açık olması,
  - işlem `kind` alanının base token'a göre olması,
  - havuz sayılarının endpoint'e göre farklı bakış açısıyla gelmesi (pools/multi'den sadece composition alanları okunur),
  - 300 işlemin yüksek hacimli token'larda sadece birkaç saniyeyi kapsaması,
  - `label` alanının boş gelmesi.

  Her tuzağın [packages/core/test/risk/pitfalls.test.ts](packages/core/test/risk/pitfalls.test.ts) içinde en az bir testi vardır.

## Aşama durumu

- [x] **Aşama 1:** monorepo iskeleti, `.gitignore`/`.env.example`, bu dosya, `docs/endpoints.md`, ham veri script'i (core). Pro anahtarla canlı doğrulandı. *Onaylandı (2026-12-05).*
- [x] **Aşama 2:** risk motoru (config + facts + rules + score + engine), tuzak testleri, `assess` CLI, 5 token ile canlı deneme. Kullanıcı kararlarıyla revize edildi (2026-12-05):
  - çıkış likiditesi,
  - yaş tabanı,
  - honeypot ve kilitli likidite kaldırıldı,
  - `gt_verified` şartı korundu,
  - boşaltılmış havuz tabanı (`LIQUIDITY_PULLED`), likit stake SOL türevleri ve kısa pencerede satış baskısı eklendi,
  - sınırlı mod canlı denendi; anahtarsız istekler ölçülen hıza ayarlandı.

  *Onaylandı (2026-12-05).* Sınırlı modun arayüzde gösterilmesi sonraki aşamalarda.
- [x] **Aşama 3:** TR/EN rapor modülü (`report/glossary.ts`, `format.ts`, `report.ts`), `report` CLI ve testleri. Bulgular eşleşen eşik adımını yapısal olarak da taşır (`Finding.step`). LLM katmanı henüz yok; isteğe bağlı kalacak. *Kullanıcı onayı bekleniyor.*
- [ ] Sonraki aşamalar: isteğe bağlı LLM katmanı, API rotası, web arayüzü, cüzdan taraması
