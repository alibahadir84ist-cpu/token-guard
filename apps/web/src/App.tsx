/** Attribution required wherever CoinGecko data is shown (see CLAUDE.md). */
export const COINGECKO_URL = 'https://www.coingecko.com';

/**
 * Phase 1 placeholder. The address box, report card, TR/EN switch and wallet scan
 * arrive in later phases.
 */
export function App() {
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 640, margin: '3rem auto', padding: '0 1rem' }}>
      <h1>Token Guard</h1>
      <p>Check a Solana token before you buy it: a 0-100 risk score with plain-language reasons.</p>

      <p style={{ fontSize: '0.85rem', color: '#555' }}>
        This is a security tool, not investment advice.
      </p>

      <footer style={{ marginTop: '2rem', fontSize: '0.85rem' }}>
        <a href={COINGECKO_URL} target="_blank" rel="noopener noreferrer">
          Data provided by CoinGecko
        </a>
      </footer>
    </main>
  );
}
