// Token launch radar: an entry for make.fun's token-radar-01 (program/v1, Node 22, standard library only).
//
// main.ts reads the sealed snapshot (/input/snapshot.json, or --input <file|dir>), scores every
// protocol that records no token with the model in lib/model.ts, and writes the gate's files:
//
//   board.json     the ranked board: every pre-token protocol, its rank, implied value and farm plan
//   data.js        the same board plus the protocols that already trade, for the page
//   dashboard/     this repository's page (index.html, app.css, app.js), copied as is
//   screenshots/   this repository's three screenshots of that page, copied as is
//   dossier.json   the summary the judge reads, written last with make.fun's vendored library
//
// Outside the grader, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot, summaryLine } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The gate's text cap for the dossier; the judge reads at most this much of the page's source. */
const TEXT_MAX_BYTES = 65_536;
/** The gate's screenshot limits: three or four whole PNGs, each at most 512 KiB. */
const SHOTS = { min: 3, max: 4, max_bytes: 524_288, long_max: 1440, short_min: 800 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

/** A PNG's pixel size from its IHDR chunk, or null when the bytes are not a PNG. */
function pngSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 24 || bytes.toString('latin1', 1, 4) !== 'PNG') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function fail(message: string): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(1);
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) fail(`no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input`);
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) fail(`the model wrote a board the gate refuses: ${issue}`);

// The screenshots are checked before anything is written: a page cannot be handed in without them.
const shotDir = join(here, 'screenshots');
const shotNames = existsSync(shotDir) ? readdirSync(shotDir).filter((n) => !n.startsWith('.')).sort() : [];
if (shotNames.length < SHOTS.min || shotNames.length > SHOTS.max) {
  fail(`screenshots/ holds ${shotNames.length} images: hand in 3, the board, a detail view and a filtered view`);
}
for (const name of shotNames) {
  if (!IMAGE_NAME.test(name)) fail(`screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`);
  const bytes = readFileSync(join(shotDir, name));
  if (bytes.length > SHOTS.max_bytes) fail(`screenshots/${name}: ${bytes.length} bytes, over the ${SHOTS.max_bytes} cap`);
  const size = pngSize(bytes);
  if (size === null) fail(`screenshots/${name}: not a PNG`);
  const longSide = Math.max(size.width, size.height);
  const shortSide = Math.min(size.width, size.height);
  if (longSide > SHOTS.long_max || shortSide < SHOTS.short_min) {
    fail(`screenshots/${name}: ${size.width}x${size.height}, long side at most ${SHOTS.long_max} and short side at least ${SHOTS.short_min}`);
  }
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

const dashboard = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
if (!dashboard.includes('index.html')) fail('dashboard/ has no index.html');
if (!dashboard.some((n) => n.endsWith('.css'))) fail('dashboard/ has no .css file');
if (!dashboard.some((n) => n.endsWith('.js'))) fail('dashboard/ has no .js file');
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));

// The dossier is written last: the scorer rebuilds it from this /output and compares the bytes.
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: { max: SHOTS.max, max_bytes: SHOTS.max_bytes },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${radar.rows.length} rows ranked, ${snapshot.watchlist.length} on the watchlist\n` +
    `token radar: ${summaryLine(radar)}\n` +
    `token radar: wrote board.json, data.js, dashboard/ (${dashboard.length} files), screenshots/ (${shotNames.length} images) and dossier.json into ${out}\n`,
);
