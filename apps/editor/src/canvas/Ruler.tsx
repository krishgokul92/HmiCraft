/** Rulers on the top and left of the canvas (07 § 7.3). Drag from a ruler to create a guide. */
import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';

import { useAppTheme } from '../state/app-theme';
import { rulerStep, type ViewState } from './viewport';

export const RULER_SIZE = 20;

export function Ruler({
  axis,
  view,
  length,
  guides,
  onStartGuide,
}: {
  axis: 'x' | 'y';
  view: ViewState;
  length: number;
  guides: readonly number[];
  onStartGuide(e: ReactPointerEvent<HTMLCanvasElement>): void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const theme = useAppTheme((s) => s.theme);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = axis === 'x' ? length : RULER_SIZE;
    const h = axis === 'x' ? RULER_SIZE : length;
    c.width = Math.max(1, Math.round(w * dpr));
    c.height = Math.max(1, Math.round(h * dpr));
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // The page's colors: a canvas cannot use CSS variables.
    const css = getComputedStyle(c);
    const color = (name: string) => css.getPropertyValue(name).trim();
    g.fillStyle = color('--panel');
    g.fillRect(0, 0, w, h);
    g.strokeStyle = color('--border');
    g.fillStyle = color('--muted');
    g.font = '10px system-ui, sans-serif';
    const step = rulerStep(view.scale);
    const minor = step / 5;
    const offset = axis === 'x' ? view.x : view.y;
    const start = Math.floor(-offset / view.scale / minor) * minor;
    const end = (length - offset) / view.scale;
    g.beginPath();
    for (let v = start; v <= end; v += minor) {
      const s = Math.round(v * view.scale + offset) + 0.5;
      const major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
      const tick = major ? RULER_SIZE : 5;
      if (axis === 'x') {
        g.moveTo(s, RULER_SIZE);
        g.lineTo(s, RULER_SIZE - tick);
        if (major) g.fillText(String(Math.round(v)), s + 3, 10);
      } else {
        g.moveTo(RULER_SIZE, s);
        g.lineTo(RULER_SIZE - tick, s);
        if (major) {
          g.save();
          g.translate(10, s + 3);
          g.rotate(-Math.PI / 2);
          g.fillText(String(Math.round(v)), 0, 0);
          g.restore();
        }
      }
    }
    g.stroke();
    g.strokeStyle = color('--select');
    g.beginPath();
    for (const v of guides) {
      const s = Math.round(v * view.scale + offset) + 0.5;
      if (axis === 'x') {
        g.moveTo(s, 0);
        g.lineTo(s, RULER_SIZE);
      } else {
        g.moveTo(0, s);
        g.lineTo(RULER_SIZE, s);
      }
    }
    g.stroke();
  }, [axis, view, length, guides, theme]);

  return (
    <canvas
      ref={ref}
      className={`ruler ruler-${axis}`}
      title="Drag to create a guide"
      onPointerDown={(e) => {
        // Hand the drag to the overlay so it can follow the pointer across the canvas.
        const svg = e.currentTarget.parentElement?.querySelector('svg.overlay');
        if (svg instanceof SVGSVGElement) svg.setPointerCapture(e.pointerId);
        onStartGuide(e);
      }}
    />
  );
}
