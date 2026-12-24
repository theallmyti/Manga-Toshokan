// Writes docs/MAP.md from the comments in app/, so people and agents find things without reading every file.
// Run: node tools/map.mjs (add --check to only compare; tests/core/map.test.mjs does that).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Every .js file under a folder, in a fixed order. Input: folder path. Result: paths. */
function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.js') ? [join(dir, e.name)] : []));
}

/** Builds the map. Result: { text, missing }, where missing lists files and functions without a comment. */
export function buildMap() {
  const lines = ['# Map of app/', '', 'Made by `node tools/map.mjs`. Do not edit by hand.', ''];
  const missing = [];
  for (const path of files(join(ROOT, 'app'))) {
    const name = relative(ROOT, path).replaceAll('\\', '/');
    const code = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
    const head = code.match(/^\/\/ (.+)/);
    if (!head) missing.push(name);
    lines.push(`## ${name}`, head ? head[1] : '', '');
    for (const m of code.matchAll(/^(export )?(?:async )?function (\w+)\(/gm)) {
      const before = code.slice(0, m.index).match(/\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\n$/);
      if (!before) { missing.push(`${name} ${m[2]}`); continue; }
      const first = before[1].replace(/\n?\s*\*\s?/g, ' ').replace(/\s+/g, ' ').trim().split(/(?<=\.)\s/)[0];
      lines.push(`- \`${m[2]}\`${m[1] ? '' : ' (inside)'}: ${first}`);
    }
    lines.push('');
  }
  return { text: lines.join('\n'), missing };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { text, missing } = buildMap();
  if (missing.length) { console.error('No comment:', missing.join(', ')); process.exit(1); }
  if (process.argv.includes('--check')) process.exit(readFileSync(join(ROOT, 'docs/MAP.md'), 'utf8').replaceAll('\r\n', '\n') === text ? 0 : 1);
  writeFileSync(join(ROOT, 'docs/MAP.md'), text);
}
