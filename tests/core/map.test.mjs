// Every file and function has its comment, docs/MAP.md is current, and core/ stays free of screen and network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { buildMap } from '../../tools/map.mjs';

const at = (p) => new URL(`../../${p}`, import.meta.url);

test('every file and function is explained and the map is current', () => {
  const { text, missing } = buildMap();
  assert.deepEqual(missing, []);
  assert.equal(readFileSync(at('docs/MAP.md'), 'utf8').replaceAll('\r\n', '\n'), text, 'run: node tools/map.mjs');
});

test('core/ never touches the screen, storage or network', () => {
  for (const f of readdirSync(at('app/core'))) {
    const code = readFileSync(at(`app/core/${f}`), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert.doesNotMatch(code, /\b(document|window|localStorage|indexedDB|fetch|XMLHttpRequest|Date\.now|setTimeout)\b/, f);
  }
});
