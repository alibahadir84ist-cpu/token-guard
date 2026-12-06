import { describe, expect, it } from 'vitest';
import { linkTo, searchWith, secondsLeft, shortAddress, startFrom, withoutAddress } from '../src/share';

const NIGHT = '7iEqGxiLxvZMBGRh2eUh65J72MTiSDZqwtdgBCJLeA22';

describe('how a visit starts', () => {
  it('shows the example without an address', () => {
    for (const search of ['', '?', '?t=', '?t=%20%20', '?lang=tr']) expect(startFrom(search), search).toEqual({ kind: 'example' });
  });

  it('checks a Solana address from ?t= at once, trimmed', () => {
    expect(startFrom(`?t=${NIGHT}`)).toEqual({ kind: 'check', address: NIGHT });
    expect(startFrom(`?lang=tr&t=%20${NIGHT}%20`)).toEqual({ kind: 'check', address: NIGHT });
  });

  it('fills the box with anything else, for the field error', () => {
    expect(startFrom('?t=hello')).toEqual({ kind: 'invalid', address: 'hello' });
    expect(startFrom(`?t=${NIGHT}0`)).toEqual({ kind: 'invalid', address: `${NIGHT}0` });
  });
});

describe('the link to a check', () => {
  it('sets t and keeps any other parameter', () => {
    expect(searchWith('', NIGHT)).toBe(`?t=${NIGHT}`);
    expect(searchWith('?lang=tr', NIGHT)).toBe(`?lang=tr&t=${NIGHT}`);
    expect(searchWith(`?t=old&x=1`, NIGHT)).toBe(`?t=${NIGHT}&x=1`);
  });

  it('opens the page on the same path', () => {
    expect(linkTo({ origin: 'https://example.test', pathname: '/' }, NIGHT)).toBe(`https://example.test/?t=${NIGHT}`);
    expect(linkTo({ origin: 'http://localhost:5173', pathname: '/app/' }, NIGHT)).toBe(
      `http://localhost:5173/app/?t=${NIGHT}`,
    );
  });
});

describe('the URL during a wallet scan', () => {
  it('drops the token address and keeps any other parameter', () => {
    expect(withoutAddress({ pathname: '/', search: `?t=${NIGHT}` })).toBe('/');
    expect(withoutAddress({ pathname: '/', search: `?lang=tr&t=${NIGHT}` })).toBe('/?lang=tr');
    expect(withoutAddress({ pathname: '/app/', search: '' })).toBe('/app/');
  });
});

describe('short address', () => {
  it('keeps the first and last four characters, as wallets do', () => {
    expect(shortAddress(NIGHT)).toBe('7iEq…eA22');
    expect(shortAddress('short')).toBe('short');
  });
});

describe('countdown after a 429', () => {
  it('counts whole seconds up, and stops at 0', () => {
    expect(secondsLeft(30_000, 0)).toBe(30);
    expect(secondsLeft(30_000, 29_001)).toBe(1);
    expect(secondsLeft(30_000, 30_000)).toBe(0);
    expect(secondsLeft(30_000, 45_000)).toBe(0);
  });
});
