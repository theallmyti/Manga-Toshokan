// Moved websites: old links and site names are rewritten, look-alike hosts are left alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { currentAddress } from '../../app/core/addresses.js';

test('aquareader links and names become aquamanga, nothing else changes', () => {
  assert.equal(currentAddress('https://aquareader.org/manga/a-b/'), 'https://aquamanga.io/manga/a-b/');
  assert.equal(currentAddress('http://www.AquaReader.net/x?y=1'), 'http://aquamanga.io/x?y=1');
  assert.equal(currentAddress('aquareader.net'), 'aquamanga.io');
  for (const same of ['https://aquareader.org.evil.example/x', 'https://evil.example/aquareader.org', 'https://notaquareader.org/', 'https://mangadex.org/title/1', '', null, undefined]) {
    assert.equal(currentAddress(same), same);
  }
});
