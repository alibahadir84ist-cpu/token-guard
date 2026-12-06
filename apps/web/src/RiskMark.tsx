import type { FactMark } from '@token-guard/core/browser';

/** Glyphs drawn as text; the severe cross is drawn as a shape, so it looks the same in every font. */
const GLYPHS: Readonly<Record<Exclude<FactMark, 'severe'>, string>> = {
  caution: '!',
  unknown: '?',
  info: 'i',
  // A dash, never a check mark: "no risk found" must not read as "safe".
  clear: '–',
};

export interface RiskMarkProps {
  mark: FactMark;
  /** The mark in words for screen readers; leave it out where the words next to it already say it. */
  label?: string;
}

/**
 * A row's mark: a white cross on red (strong risk sign), a black "!" on amber with a black border
 * (risk sign), "?" and "i" in a black box, and a bare dash for no risk found. Amber is only ever a
 * fill under a black glyph.
 */
export function RiskMark({ mark, label }: RiskMarkProps) {
  return (
    <span className={`mark mark-${mark}`}>
      <span className="mark-glyph" aria-hidden="true">
        {mark === 'severe' ? <Cross /> : GLYPHS[mark]}
      </span>
      {label !== undefined && <span className="sr-only">{label}</span>}
    </span>
  );
}

function Cross() {
  return (
    <svg viewBox="0 0 12 12" focusable="false">
      <path d="M2 2 10 10M10 2 2 10" stroke="currentColor" strokeWidth="2.5" strokeLinecap="square" fill="none" />
    </svg>
  );
}
