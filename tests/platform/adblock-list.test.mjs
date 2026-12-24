// Tests the block-list parser in tools/adblock-list.mjs with a small hosts sample.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHosts, sourceNote } from '../../tools/adblock-list.mjs';

test('keeps only 0.0.0.0 domains, sorted and de-duplicated', () => {
  const sample = [
    '# comment', '127.0.0.1 localhost', '127.0.0.1 localhost.localdomain', '::1 ip6-localhost',
    '0.0.0.0 0.0.0.0', '0.0.0.0 local', '', '0.0.0.0 zeta.example', '0.0.0.0 Ads.Example  # trailing',
    '0.0.0.0 ads.example', '0.0.0.0 bad_host!.example', '0.0.0.0 nodot', '1.2.3.4 other.example', '0.0.0.0',
  ].join('\r\n');
  assert.deepEqual(parseHosts(sample), ['ads.example', 'zeta.example']);
});

test('source note carries the url, count and licence', () => {
  const note = sourceNote(5, '2026-01-01');
  assert.match(note, /StevenBlack\/hosts/);
  assert.match(note, /Domains: 5/);
  assert.match(note, /MIT/);
});
