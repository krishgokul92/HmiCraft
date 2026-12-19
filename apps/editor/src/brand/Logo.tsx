/** The HmiCraft mark and name (07 § 7.1), drawn in the colors of the current editor theme. */
import { MARK, MARK_SMALL, WORDMARK, WORDMARK_WIDTH, type LogoShape } from './logo-paths';

function shape(s: LogoShape, key: number) {
  const color = s.tone === 'ink' ? 'currentColor' : 'var(--logo-lit)';
  return s.stroke === undefined ? (
    <path key={key} d={s.d} fill={color} />
  ) : (
    <path key={key} d={s.d} fill="none" stroke={color} strokeWidth={s.stroke} />
  );
}

/** The gauge C alone: title bar, empty states. Decorative next to the name in text. */
export function LogoMark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 96 96" aria-hidden="true">
      {(size <= 32 ? MARK_SMALL : MARK).map(shape)}
    </svg>
  );
}

/** The name with the gauge as its C. */
export function Wordmark({ height }: { height: number }) {
  return (
    <svg
      width={(WORDMARK_WIDTH * height) / 100}
      height={height}
      viewBox={`0 0 ${WORDMARK_WIDTH} 100`}
      role="img"
      aria-label="HmiCraft"
    >
      {WORDMARK.map((letter) => (
        <g key={letter.x} transform={`translate(${letter.x} 0)`}>
          {letter.shapes.map(shape)}
        </g>
      ))}
    </svg>
  );
}
