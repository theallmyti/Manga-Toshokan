// Asks the person's own AI service to choose from the new series. Used by start.js.
// The send function is given in: send({ url, key, body }) -> { status, text }, so tests need no network.

import { PROVIDERS, pickModel, pickPrompt, readPicks } from '../core/ai.js';

/** An error with a sentence the person can act on. */
function problem(status, name) {
  if (status === 401 || status === 403) return new Error(`${name} did not accept this key.`);
  if (status === 429) return new Error(`${name} says the limit for this key is used up. Try again later.`);
  if (!status) return new Error(`Could not reach ${name}. Check your connection.`);
  return new Error(`${name} could not answer (error ${status}).`);
}

/** Sends one request and returns the parsed answer. */
async function call(send, name, url, key, body) {
  let res;
  try { res = await send({ url, key, body }); } catch { res = null; }
  if (res?.status !== 200) throw problem(res?.status ?? 0, name);
  try { return JSON.parse(res.text); } catch { throw problem(200, name); }
}

/** Finds the model to use for this key. Also proves the key works, because listing needs it. */
export async function modelFor(provider, key, send) {
  const p = PROVIDERS[provider];
  if (!p) throw new Error('Choose which company your key is from.');
  // OpenRouter shows its model list to anyone, so the key is proved on its own key address instead.
  if (provider === 'openrouter') await call(send, p.name, `${p.base}/key`, key);
  const data = p.fixed && provider === 'openrouter' ? {} : await call(send, p.name, `${p.base}/models`, key);
  const model = p.fixed ?? pickModel(provider, (data.data ?? []).map((m) => m.id));
  if (!model) throw new Error(`${p.name} offered no model this app can use.`);
  return model;
}

/** Puts one question and returns the answer text. Claude uses its own format; the others share one. */
async function ask(provider, key, model, prompt, send) {
  const p = PROVIDERS[provider];
  const messages = [{ role: 'user', content: prompt }];
  if (provider === 'anthropic') {
    const body = JSON.stringify({ model, max_tokens: 8000, output_config: { effort: 'low' }, fallbacks: 'default', messages });
    const data = await call(send, p.name, `${p.base}/messages`, key, body);
    if (data.stop_reason === 'refusal') throw new Error(`${p.name} declined to answer.`);
    return (data.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  }
  const data = await call(send, p.name, `${p.base}/chat/completions`, key, JSON.stringify({ model, messages }));
  return data.choices?.[0]?.message?.content ?? '';
}

/**
 * The whole job. Input: provider id, key, library entries, suggestions, send.
 * Result: { picks: [{ id, why }], model }. Rejects with a readable sentence.
 */
export async function aiPicks(provider, key, entries, suggestions, send) {
  if (!suggestions.length) throw new Error('There are no new series to choose from yet. Pull down to refresh.');
  const model = await modelFor(provider, key, send);
  const { prompt, candidates } = pickPrompt(entries, suggestions);
  const picks = readPicks(await ask(provider, key, model, prompt, send), candidates);
  if (!picks.length) throw new Error('The answer could not be read. Try again.');
  return { picks, model };
}
