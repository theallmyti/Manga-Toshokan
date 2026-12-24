// Tests for recognising AI keys, choosing a model, asking for picks and cropping a profile photo.
// Run with: node --test "tests/**/*.test.mjs". No network: the send function is a stand-in.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectProvider, pickModel, pickPrompt, providerFor, readPicks } from '../../app/core/ai.js';
import { aiPicks } from '../../app/data/aipicks.js';
import { cropRect, moveCrop } from '../../app/ui/photo.js';

const entries = [
  { id: '1', title: 'Public One', status: 'reading', chapter: 40, genres: ['Action'] },
  { id: '2', title: 'Hidden Two', status: 'reading', chapter: 9, private: true },
  { id: '3', title: 'Binned Three', status: 'reading', chapter: 3, trashedAt: 5 },
];
const suggestions = [{ id: 'a', title: 'New A', genres: ['Action'] }, { id: 'b', title: 'New B', genres: [] }];

test('a key is recognised only when its start is certain', () => {
  assert.equal(detectProvider('AIzaSyExample'), 'gemini');
  assert.equal(detectProvider('sk-ant-example'), 'anthropic');
  assert.equal(detectProvider('sk-or-v1-example'), 'openrouter');
  assert.equal(detectProvider('sk-proj-example'), 'openai');
  assert.equal(detectProvider('gsk_example'), 'groq');
  assert.equal(detectProvider('xai-example'), 'xai');
  assert.equal(detectProvider('sk-abc123'), '');
  assert.equal(providerFor('sk-abc123', ''), '');
  assert.equal(providerFor('sk-abc123', 'deepseek'), 'deepseek');
  assert.equal(providerFor('AIzaSyExample', 'deepseek'), 'gemini');
});

test('the model comes from the company list, newest first', () => {
  assert.equal(pickModel('gemini', ['models/gemini-2.0-flash', 'models/gemini-3.1-flash', 'models/gemini-3.1-flash-image', 'models/text-embedding-004']), 'gemini-3.1-flash');
  assert.equal(pickModel('deepseek', ['deepseek-reasoner', 'deepseek-chat']), 'deepseek-chat');
  assert.equal(pickModel('openai', []), '');
});

test('private and binned series never go into the question', () => {
  const { prompt } = pickPrompt(entries, suggestions);
  assert.match(prompt, /Public One/);
  assert.doesNotMatch(prompt, /Hidden Two|Binned Three/);
});

test('only listed numbers are accepted from an answer', () => {
  const answer = 'Sure:\n{"picks":[{"n":2,"why":"fits"},{"n":2},{"n":9},{"n":1,"why":"too"}]}';
  assert.deepEqual(readPicks(answer, suggestions), [{ id: 'b', why: 'fits' }, { id: 'a', why: 'too' }]);
  assert.deepEqual(readPicks('no json here', suggestions), []);
});

test('picks are asked from one company only, in its own format', async () => {
  const seen = [];
  const send = async (req) => {
    seen.push(req);
    if (req.url.endsWith('/models')) return { status: 200, text: JSON.stringify({ data: [{ id: 'deepseek-chat' }] }) };
    return { status: 200, text: JSON.stringify({ choices: [{ message: { content: '{"picks":[{"n":1,"why":"yes"}]}' } }] }) };
  };
  const out = await aiPicks('deepseek', 'sk-test', entries, suggestions, send);
  assert.deepEqual(out, { picks: [{ id: 'a', why: 'yes' }], model: 'deepseek-chat' });
  assert.ok(seen.every((r) => r.url.startsWith('https://api.deepseek.com/')));

  const claude = [];
  await aiPicks('anthropic', 'sk-ant-test', entries, suggestions, async (req) => {
    claude.push(req);
    return { status: 200, text: JSON.stringify(req.body ? { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"picks":[{"n":1}]}' }] } : { data: [] }) };
  });
  assert.equal(claude[1].url, 'https://api.anthropic.com/v1/messages');
  assert.equal(JSON.parse(claude[1].body).model, 'claude-opus-5-5');
});

test('a refused key gives a readable sentence', async () => {
  await assert.rejects(aiPicks('gemini', 'AIza-test', entries, suggestions, async () => ({ status: 401, text: '' })), /did not accept this key/);
  await assert.rejects(aiPicks('gemini', 'AIza-test', entries, [], async () => ({ status: 200, text: '' })), /no new series/);
});

test('the cropped square always stays inside the picture', () => {
  assert.deepEqual(cropRect(400, 200), { sx: 100, sy: 0, size: 200 });
  assert.deepEqual(cropRect(400, 200, 2, 100, 100), { sx: 300, sy: 100, size: 100 });
  assert.deepEqual(cropRect(200, 400, 99, -5, 500), { sx: 0, sy: 350, size: 50 });
});

test('an OpenRouter key is proved on the address that needs it', async () => {
  const seen = [];
  const refuse = async (req) => { seen.push(req.url); return { status: 401, text: '' }; };
  await assert.rejects(aiPicks('openrouter', 'sk-or-bad', entries, suggestions, refuse), /did not accept this key/);
  assert.deepEqual(seen, ['https://openrouter.ai/api/v1/key']);
});

test('dragging moves the picture with the finger and a pinch keeps its middle in place', () => {
  const start = { zoom: 1, x: 50, y: 50 };
  // 400x200 shows 200 pixels across: dragging right a quarter of the frame reveals 50 more on the left.
  assert.deepEqual(moveCrop(start, 400, 200, { dx: 0.25 }), { zoom: 1, x: 25, y: 50 });
  assert.equal(moveCrop(start, 400, 200, { dx: 9 }).x, 0, 'never past the edge');
  const zoomed = moveCrop(start, 400, 200, { zoom: 2, fx: 0.5, fy: 0.5 });
  const rect = cropRect(400, 200, zoomed.zoom, zoomed.x, zoomed.y);
  assert.deepEqual([rect.sx + rect.size / 2, rect.sy + rect.size / 2], [200, 100]);
  assert.equal(moveCrop(start, 400, 200, { zoom: 99 }).zoom, 4);
});
