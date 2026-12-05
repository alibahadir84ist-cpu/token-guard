# Token Guard

Solana token'ları için bir güvenlik asistanı. Bir token adresi girilir. Uygulama CoinGecko'nun onchain verisiyle 0-100 arası, açıklanabilir bir risk skoru hesaplar ve sade bir Türkçe veya İngilizce rapor verir. "Long Tail" hackathon'u (CoinGecko API x Superteam) için geliştiriliyor.

> Bu bir güvenlik aracıdır, yatırım tavsiyesi değildir. Data provided by [CoinGecko](https://www.coingecko.com).

## Durum

Risk motoru ve Türkçe/İngilizce rapor üretici hazır. API rotası, web arayüzü ve cüzdan taraması sırada.

## Çalıştırma

Gereken: Node ≥ 22.

```bash
npm install
cp .env.example .env        # COINGECKO_API_KEY'i .env içine yazın; .env repoya girmez
npm run check               # lint + typecheck + test
npm run assess -- <solana-token-adresi>   # bulgular ve kaynakları (geliştirici görünümü)
npm run report -- <solana-token-adresi>   # Türkçe ve İngilizce rapor
```

Anahtar olmadan da çalışır. Bu durumda **sınırlı mod** devreye girer ve bu her çıktıda açıkça yazılır.

## Risk skoru

- Skor kurala dayalıdır ve deterministiktir. Bütün ağırlıklar, eşikler ve taban skorlar tek bir dosyadadır: [packages/core/src/risk/config.ts](packages/core/src/risk/config.ts).
- Her bulgu, hangi endpoint'ten ve hangi alandan geldiğini gösterir: [docs/endpoints.md](docs/endpoints.md).
- Veri yoksa sonuç "bilinmiyor" olur. Eksik veri bir token'ı asla daha güvenli göstermez.
- **Çıkış likiditesi**, havuzlarda bu token'ın karşısında duran güvenilir token'ların (SOL, USDC, USDT, JitoSOL, bSOL, mSOL, JupSOL) toplam dolar değeridir; token'ı satarak havuzlardan en fazla bu kadarını alabilirsiniz ve token'ın kendi tarafındaki rezerv buna sayılmaz.

## Kaldırılan sinyaller

- **Kilitli likidite:** Alan günde bir güncelleniyor ve test edilen token'ların Solana CLMM havuzlarında hep 0 döndü; bu yüzden güvenilir bir ayrım yapmıyor, sağlıklı token'ları da riskli gösteriyordu.
- **Honeypot:** Test edilen 5 Solana token'ının hepsinde boş döndüğü için skora ve belirsizlik aralığına katılmıyor.
