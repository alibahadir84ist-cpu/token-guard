import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from '../src/App';

describe('App', () => {
  const html = renderToString(<App />);

  it('shows the CoinGecko attribution with a link', () => {
    expect(html).toContain('Data provided by CoinGecko');
    expect(html).toContain('href="https://www.coingecko.com"');
  });

  it('shows the not-investment-advice disclaimer', () => {
    expect(html).toContain('not investment advice');
  });
});
