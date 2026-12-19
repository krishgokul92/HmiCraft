/**
 * Draws the starter templates and lessons with the engine, checks that each loads without
 * problems, and makes the start page's pictures of them.
 *
 *   corepack pnpm --filter @hmicraft/schema exec tsx ../../samples/tools/template-pictures.mts
 *     [<template id>...] [--all-screens] [--webp]
 *
 * Without ids: every starter and lesson. Each project is written to native/out/templates/<id>/
 * and its start screen drawn in Play after 2.5 s of its own time (clock 10:24) to
 * native/out/templates/<id>.png; `--all-screens` draws every screen, `<id>.<screen>.png`.
 * `--webp` also writes apps/editor/src/home/pictures/templates/<id>.webp (840 px on its longer
 * side, quality 82, made by a headless browser). Exit 1 when a project has errors or warnings.
 *
 * Needs: node native/tools/build.mjs windows (proof_engine).
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { nodeHost, readProjectFiles } from '../../packages/deploy/node/host.ts';
import { packProject } from '../../packages/deploy/src/pack.ts';
import { loadPrepare } from '../../packages/deploy/src/prepare.ts';
import { loadProject, serializeDocument } from '../../packages/model/src/index.ts';
import {
  STD_FONT_PATH,
  TEMPLATES,
  templateFiles,
  type TemplateId,
} from '../../packages/std-library/src/index.ts';
import { launchBrowser, Page } from '../../tools/golden/lib/browser.ts';
import { encodePng } from '../../tools/golden/lib/images.ts';

const REPO = resolve(import.meta.dirname, '../..');
const OUT = join(REPO, 'native/out/templates');
const PICTURES = join(REPO, 'apps/editor/src/home/pictures/templates');
const ENGINE = join(REPO, 'native/build/windows-release/proof_engine.exe');
const FONT = join(REPO, 'packages/std-library/assets/fonts/InterVariable.woff2');

const args = process.argv.slice(2);
const allScreens = args.includes('--all-screens');
const webp = args.includes('--webp');
const asked = args.filter((a) => !a.startsWith('--'));
const ids = (
  asked.length > 0 ? asked : TEMPLATES.filter((t) => t.kind !== 'empty').map((t) => t.id)
) as TemplateId[];

if (!existsSync(ENGINE)) {
  console.error('Build proof_engine first: node native/tools/build.mjs windows');
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const prepare = await loadPrepare();
let failed = false;
const made: { id: string; png: string; width: number; height: number }[] = [];

for (const id of ids) {
  const template = TEMPLATES.find((t) => t.id === id);
  if (template === undefined) {
    console.error(`${id}: no such template`);
    failed = true;
    continue;
  }
  let n = 0;
  const files = templateFiles(id, template.title ?? id, (prefix) => `${prefix}_x${++n}`);
  const folder = join(OUT, id);
  rmSync(folder, { recursive: true, force: true });
  const texts = files.map((f) => ({ path: f.path, text: serializeDocument(f.kind, f.data) }));
  for (const f of texts) {
    mkdirSync(dirname(join(folder, f.path)), { recursive: true });
    writeFileSync(join(folder, f.path), f.text);
  }
  mkdirSync(dirname(join(folder, STD_FONT_PATH)), { recursive: true });
  copyFileSync(FONT, join(folder, STD_FONT_PATH));

  const { store, problems } = loadProject(texts);
  const found = [...problems, ...store.validate()].filter(
    (p) => p.severity !== 'info' || p.code !== 'lint.unusedComponent',
  );
  const serious = found.filter((p) => p.severity !== 'info');
  for (const p of found) {
    console.log(`  ${p.severity} ${p.code}: ${p.message}${p.file ? ` (${p.file})` : ''}`);
  }
  if (serious.length > 0) failed = true;

  const packed = await packProject(
    loadProject(readProjectFiles(folder)).store,
    nodeHost(folder, prepare, {}),
  );
  if (!packed.ok) {
    console.log(`${id}: does not pack: ${JSON.stringify(packed.problems).slice(0, 400)}`);
    failed = true;
    continue;
  }
  const pkg = join(OUT, `${id}.hcpkg`);
  writeFileSync(pkg, packed.bytes);
  const project = files[0]!.data;
  const screens = files.filter((f) => f.kind === 'screen').map((f) => f.data);
  const which = allScreens ? screens : screens.filter((s) => s['id'] === project['startScreen']);
  for (const scr of which) {
    const start = scr['id'] === project['startScreen'];
    const name = start ? id : `${id}.${String(scr['name']).toLowerCase().replace(/\W+/g, '-')}`;
    const out = join(OUT, `${name}.rgba`);
    const task = join(OUT, `${name}.task.json`);
    writeFileSync(
      task,
      JSON.stringify({
        package: pkg,
        out,
        mode: 'play',
        deviceProfile: template.device.id,
        locale: '',
        theme: '',
        seed: 0,
        rootDocId: start ? '' : scr['id'],
        steps: Array.from({ length: 150 }, () => 1000 / 60),
        calls: [],
        inputs: [],
        background: '#000000',
        resolution: 1,
        missingImage: 'checkerboard',
        clock: Date.UTC(2026, 0, 15, 10, 24, 0),
      }),
    );
    const run = spawnSync(ENGINE, [task], { encoding: 'utf8' });
    if (!existsSync(out)) {
      console.log(`${name}: the engine drew nothing. ${run.stdout}${run.stderr}`);
      failed = true;
      continue;
    }
    const raw = readFileSync(out);
    const img = { width: raw.readInt32LE(0), height: raw.readInt32LE(4), data: raw.subarray(8) };
    const png = join(OUT, `${name}.png`);
    writeFileSync(png, encodePng(img));
    if (start) made.push({ id, png, width: img.width, height: img.height });
    const warnings = existsSync(`${out}.json`) ? readFileSync(`${out}.json`, 'utf8') : '';
    const logged = warnings.length > 4 && !/^\{"errors":\[\],"warnings":\[\]\}/.test(warnings);
    console.log(
      `${name}: ${img.width} × ${img.height}${logged ? `, log: ${warnings.slice(0, 300)}` : ''}`,
    );
  }
  console.log(`${id}: ${serious.length === 0 ? 'no problems' : `${serious.length} problems`}`);
}

if (webp && made.length > 0) {
  mkdirSync(PICTURES, { recursive: true });
  const browser = await launchBrowser(900, 900);
  const page = await Page.open(browser.cdp, 900, 900);
  try {
    for (const m of made) {
      const url = `data:image/png;base64,${readFileSync(m.png).toString('base64')}`;
      const data = await page.evaluate<string>(
        `(async () => {
          const img = new Image(); img.src = ${JSON.stringify(url)}; await img.decode();
          const k = 840 / Math.max(img.width, img.height), w = Math.round(img.width * k), h = Math.round(img.height * k);
          const c = document.createElement('canvas'); c.width = w; c.height = h;
          const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, w, h);
          return c.toDataURL('image/webp', 0.82);
        })()`,
      );
      writeFileSync(join(PICTURES, `${m.id}.webp`), Buffer.from(data.split(',')[1]!, 'base64'));
    }
  } finally {
    await page.close();
    await browser.close();
  }
  console.log(`${made.length} pictures in ${PICTURES}`);
}
process.exit(failed ? 1 : 0);
