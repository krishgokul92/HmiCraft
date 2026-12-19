/**
 * Canvas overlay of motion guides (07 § 7.3, P1): the line the selected nodes follow
 * (05 § 5.4.6), with its start and direction. Drawn in the overlay SVG in screen px.
 */
import type { CanvasEngine } from './engine';
import { designToScreen, type ViewState } from './viewport';

/** Guides of the selected nodes, each once. */
export function GuideOverlay({
  view,
  engine,
  selection,
}: {
  view: ViewState;
  engine: CanvasEngine | null;
  selection: readonly string[];
}) {
  if (!engine) return null;
  const seen = new Set<string>();
  return selection.map((id) => {
    const guide = engine.guideOf(id);
    if (!guide || seen.has(guide.path)) return null;
    seen.add(guide.path);
    const lines = guide.lines.map((l) => l.map((p) => designToScreen(view, [p[0], p[1]])));
    const first = lines[0]?.[0];
    const last = lines[lines.length - 1] ?? [];
    const end = last[last.length - 1];
    // The direction at the end, from a point a little before it.
    const before = [...last]
      .reverse()
      .find((p) => end !== undefined && Math.hypot(p[0] - end[0], p[1] - end[1]) > 4);
    const angle =
      end && before ? (Math.atan2(end[1] - before[1], end[0] - before[0]) * 180) / Math.PI : null;
    return (
      <g key={guide.path} className="motion-guide">
        {lines.map((l, i) => (
          <polyline key={i} points={l.map((p) => `${p[0]},${p[1]}`).join(' ')} />
        ))}
        {first && <circle cx={first[0]} cy={first[1]} r={4} />}
        {end && angle !== null && (
          <path
            d="M-9 -5 L0 0 L-9 5"
            transform={`translate(${end[0]} ${end[1]}) rotate(${angle})`}
          />
        )}
      </g>
    );
  });
}
