/** Draws the pictograms of the cabins (our own icons) into one picture: icons.mts <out.png> [cycle] */
import { writeFileSync } from 'node:fs';
import { launchBrowser, Page } from '../golden/lib/browser.ts';
import { ICONS } from '../../packages/std-library/src/starters/icons.ts';
type I = { d: string; filled?: boolean; weight?: number; color?: string };
const own: Record<string, I> = {
  window: { d: 'M4 19 V11.5 L9 5 H20 V19 Z M4 12.5 H20', weight: 1.7 },
  wiper: { d: 'M3 8.5 C8 4.5 16 4.5 21 8.5 L16.5 18 H7.5 Z M12 18 L18 8.6', weight: 1.7 },
  rear: {
    d: 'M3.5 5 H20.5 V19 H3.5 Z M8 16 C6.5 14 9.5 12 8 9.5 M12 16 C10.5 14 13.5 12 12 9.5 M16 16 C14.5 14 17.5 12 16 9.5',
    weight: 1.6,
  },
  front: {
    d: 'M2.5 8 C8 4.5 16 4.5 21.5 8 L18.5 19 H5.5 Z M8.5 16.5 C7 14.5 10 12.5 8.5 10.5 M12 16.5 C10.5 14.5 13.5 12.5 12 10.5 M15.5 16.5 C14 14.5 17 12.5 15.5 10.5',
    weight: 1.6,
  },
  voice: { d: 'M5 10 V14 M9 6.5 V17.5 M13 9 V15 M17 5 V19 M21 10.5 V13.5', weight: 2 },
  hangup: {
    d: 'M3 14.5 C3 10 21 10 21 14.5 V17 L16 16 V13.6 C13.5 12.9 10.5 12.9 8 13.6 V16 L3 17 Z',
    filled: true,
  },
  brake: {
    d: 'M12 5.5 A6.5 6.5 0 1 0 12.01 5.5 Z M4.6 5 A10 10 0 0 0 4.6 19 M19.4 5 A10 10 0 0 1 19.4 19 M10.4 15.5 V8.8 H12.6 A2 2 0 0 1 12.6 12.8 H10.4',
    weight: 1.7,
  },
  arc: { d: 'M4.2 17 A8.6 8.6 0 0 1 12 3.4', weight: 2.2, color: '#4aa3ff' },
  arc2: { d: 'M12 3.4 A8.6 8.6 0 0 1 19.8 17', weight: 2.2, color: '#ff5148' },
  air: {
    d: 'M9 4.5 A1.8 1.8 0 1 0 9.01 4.5 M7.5 9 L8.5 15 H14 L15.5 20 M20 7.5 H14.5 M16.5 5.5 L14.5 7.5 L16.5 9.5 M20.5 13 H17',
    weight: 1.8,
  },
  horn: {
    d: 'M3.5 9.8 H7.5 L17 5.4 V18.6 L7.5 14.2 H3.5 Z M7.6 14.4 L8.8 18.8 H11.2 L10.4 15.4 M20 8.8 A4.6 4.6 0 0 1 20 15.2',
    weight: 1.7,
  },
  gearD: { d: 'M8 5 V19 H11 A7 7 0 0 0 11 5 Z', weight: 2.1 },
  gearN: { d: 'M7.4 19 V5 L16.6 19 V5', weight: 2.1 },
  gearR: { d: 'M8 19 V5 H12.9 A3.9 3.9 0 0 1 12.9 12.8 H8 M12.6 12.8 L16.6 19', weight: 2.1 },
};
const all = { ...(ICONS as Record<string, I>), ...own };
// Those of the vehicles with a handlebar, as in lib.py (CYCLE_ICONS).
const cycle =
  'chevronLeft chevronRight horn power lowBeam highBeam turnLeft turnRight warning home plus minus wiper gearD gearN gearR';
const cars = [
  'previous',
  'next',
  'minus',
  'plus',
  'phone',
  'hangup',
  'voice',
  'cruise',
  'lowBeam',
  'turnLeft',
  'turnRight',
  'highBeam',
  'wiper',
  'window',
  'lock',
  'brake',
  'fan',
  'air',
  'temperature',
  'snowflake',
  'seat',
  'front',
  'rear',
  'wind',
  'arc',
  'arc2',
  'chevronLeft',
  'chevronRight',
  'power',
  'home',
  'car',
  'warning',
];
const names = process.argv[3] === 'cycle' ? cycle.split(' ') : cars;
const cell = (n: string, i: number): string => {
  const k = all[n]!;
  const c = k.color ?? '#fff';
  return `<svg x="${(i % 8) * 128}" y="${Math.floor(i / 8) * 128}" width="128" height="128" viewBox="-2 -2 28 28"><path d="${k.d}" fill="${k.filled ? c : 'none'}" stroke="${k.filled ? 'none' : c}" stroke-width="${k.weight ?? 1.8}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
};
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="512">${names.map(cell).join('')}</svg>`;
const b = await launchBrowser(1024, 512);
try {
  const p = await Page.open(b.cdp, 1024, 512);
  const url = await p.evaluate<string>(
    `(async()=>{const i=new Image();i.src='data:image/svg+xml;base64,'+btoa(${JSON.stringify(svg)});await i.decode();const c=document.createElement('canvas');c.width=1024;c.height=512;c.getContext('2d').drawImage(i,0,0);return c.toDataURL('image/png')})()`,
  );
  writeFileSync(process.argv[2]!, Buffer.from(url.split(',')[1]!, 'base64'));
  console.log(names.join(' '));
} finally {
  await b.close();
}
