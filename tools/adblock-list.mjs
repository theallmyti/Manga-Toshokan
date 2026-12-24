// Builds the reader's block list: downloads the StevenBlack hosts file, keeps only domain names and writes
// android/app/src/main/assets/adblock/hosts.txt.gz and SOURCE.md. Run: node tools/adblock-list.mjs. Used by ReaderSheet's AdBlock.
import { mkdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const SOURCE_URL = 'https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts';
const OUT = fileURLToPath(new URL('../android/app/src/main/assets/adblock/', import.meta.url));
const SKIP = new Set(['localhost', 'localhost.localdomain', 'local', 'broadcasthost', 'ip6-localhost', 'ip6-loopback',
  'ip6-localnet', 'ip6-mcastprefix', 'ip6-allnodes', 'ip6-allrouters', 'ip6-allhosts', '0.0.0.0']);
const DOMAIN = /^(?=.{1,253}$)([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z]{2,63}$/;

/** Reads hosts-file text and returns the sorted, de-duplicated domain names from its `0.0.0.0 domain` lines. Bad lines are skipped. */
export function parseHosts(text) {
  const names = new Set();
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const [ip, host] = line.split(/\s+/);
    if (ip !== '0.0.0.0' || !host) continue;
    const name = host.toLowerCase();
    if (SKIP.has(name) || !DOMAIN.test(name)) continue;
    names.add(name);
  }
  return [...names].sort();
}

/** Text for SOURCE.md: where the list came from, when, how many names, and the MIT credit. */
export function sourceNote(count, date) {
  return `# Ad block list\n\nSource: ${SOURCE_URL}\nDownloaded: ${date}\nDomains: ${count}\n\n`
    + 'Built by `node tools/adblock-list.mjs`: only the domain of each `0.0.0.0 domain` line is kept, sorted, one per line, gzip.\n\n'
    + '## Licence (MIT)\n\nStevenBlack/hosts, Copyright (c) 2016 Steven Black. The MIT licence:\n\n'
    + 'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), '
    + 'to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, '
    + 'and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\n'
    + 'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\n'
    + 'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, '
    + 'FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER '
    + 'LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.\n';
}

/** Downloads, parses and writes both files. Fails (throws) when the download fails or the list looks too small. */
async function main() {
  const res = await fetch(SOURCE_URL);
  if (!res.ok) throw new Error(`download failed: ${res.status}`);
  const names = parseHosts(await res.text());
  if (names.length < 1000) throw new Error(`only ${names.length} domains; refusing to write`);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(OUT + 'hosts.txt.gz', gzipSync(Buffer.from(names.join('\n') + '\n'), { level: 9, mtime: 0 }));
  writeFileSync(OUT + 'SOURCE.md', sourceNote(names.length, new Date().toISOString().slice(0, 10)));
  console.log(`wrote ${names.length} domains`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(e.message); process.exit(1); });
