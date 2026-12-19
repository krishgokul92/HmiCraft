/**
 * Downloads the third-party sources listed in third_party/deps.json into native/.deps (ignored by
 * git), checks their SHA-256 and unpacks each into its own folder.
 *
 *   node native/tools/fetch-deps.mjs            all parts
 *   node native/tools/fetch-deps.mjs yoga stb   only these
 *
 * A part without a checksum is refused, unless --record is given: that writes the checksum of the
 * file just downloaded into deps.json (for adding or updating a part).
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const listFile = join(root, 'third_party', 'deps.json');
const deps = JSON.parse(await readFile(listFile, 'utf8'));
const home = join(root, '.deps');
const downloads = join(home, 'downloads');

const args = process.argv.slice(2);
const record = args.includes('--record');
const wanted = args.filter((a) => !a.startsWith('--'));
const names = wanted.length > 0 ? wanted : Object.keys(deps);

async function sha256(file) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

async function download(url, file) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(`${file}.part`));
  await rename(`${file}.part`, file);
}

/**
 * Windows ships bsdtar, which reads .tar.gz, .tar.xz and .zip. `only` keeps the named top-level
 * files and folders and leaves out the rest (tests, documentation, links Windows cannot create).
 */
function unpack(file, to, only = []) {
  const tar =
    process.platform === 'win32' ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
  const picks = only.map((name) => `*/${name}`);
  const r = spawnSync(tar, ['-xf', file, '-C', to, '--strip-components', '1', ...picks], {
    stdio: 'inherit',
  });
  if (r.status !== 0) throw new Error(`cannot unpack ${file}`);
}

await mkdir(downloads, { recursive: true });
for (const name of names) {
  const dep = deps[name];
  if (!dep) throw new Error(`unknown part "${name}"; known: ${Object.keys(deps).join(', ')}`);
  const target = join(home, name);
  const stamp = join(target, '.version');
  const file = join(downloads, dep.file);
  if (existsSync(stamp) && (await readFile(stamp, 'utf8')) === dep.sha256 && dep.sha256) {
    console.log(`${name} ${dep.version}: ready`);
    continue;
  }
  if (!existsSync(file)) {
    console.log(`${name} ${dep.version}: downloading ${dep.url}`);
    await download(dep.url, file);
  }
  const sum = await sha256(file);
  if (!dep.sha256) {
    if (!record) throw new Error(`${name}: no checksum in deps.json (use --record once)`);
    dep.sha256 = sum;
    await writeFile(listFile, `${JSON.stringify(deps, null, 2)}\n`);
  } else if (sum !== dep.sha256) {
    throw new Error(`${name}: checksum is ${sum}, expected ${dep.sha256}`);
  }
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  if (/\.(tar\.gz|tar\.xz|zip)$/.test(dep.file)) unpack(file, target, dep.only);
  else await copyFile(file, join(target, dep.file));
  await writeFile(stamp, dep.sha256);
  console.log(`${name} ${dep.version}: ready`);
}
