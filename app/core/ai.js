// Works out which AI company a pasted key belongs to, writes the question for For You, and reads the answer.
// Pure rules: no screen, storage or network. Used by data/aipicks.js and screens/settings.js.

/** The companies the app can talk to. `models` lists, best first, patterns for the model to use from their own list. */
export const PROVIDERS = {
  gemini: { name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', models: [/^gemini-[\d.]+-flash$/, /gemini.*flash(?!.*(image|tts|live|audio|embed|lite))/, /^gemini/] },
  anthropic: { name: 'Anthropic Claude', base: 'https://api.anthropic.com/v1', fixed: 'claude-opus-5-5' },
  openai: { name: 'OpenAI', base: 'https://api.openai.com/v1', models: [/^gpt-[\d.]+-mini$/, /^gpt-.*mini(?!.*(audio|realtime|tts|transcribe|search))/, /^gpt-[\d.]+$/] },
  deepseek: { name: 'DeepSeek', base: 'https://api.deepseek.com', models: [/chat/, /flash/, /^deepseek/] },
  openrouter: { name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', fixed: 'openrouter/auto' },
  groq: { name: 'Groq', base: 'https://api.groq.com/openai/v1', models: [/llama.*versatile/, /llama(?!.*guard)/] },
  xai: { name: 'xAI Grok', base: 'https://api.x.ai/v1', models: [/grok.*(mini|fast)(?!.*image)/, /^grok(?!.*(image|video))/] },
};

/**
 * Recognises a key by how it starts. Result: a provider id, or '' when the start does not say for certain
 * (several companies use "sk-"). Then the person chooses; a key is never tried on several companies.
 */
export function detectProvider(key) {
  const k = String(key ?? '').trim();
  if (k.startsWith('sk-ant-')) return 'anthropic';
  if (k.startsWith('sk-or-')) return 'openrouter';
  if (k.startsWith('sk-proj-') || k.startsWith('sk-svcacct-')) return 'openai';
  if (k.startsWith('AIza')) return 'gemini';
  if (k.startsWith('gsk_')) return 'groq';
  if (k.startsWith('xai-')) return 'xai';
  return '';
}

/** The provider to use: what the key says, otherwise what the person chose, otherwise ''. */
export function providerFor(key, chosen) {
  return detectProvider(key) || (Object.hasOwn(PROVIDERS, chosen) ? chosen : '');
}

/** Picks a model from the company's own list. Input: provider id and model ids. Result: an id or ''. */
export function pickModel(id, listed) {
  const names = listed.map((n) => String(n).replace(/^models\//, '')).filter((n) => !/embed|whisper|tts|moderation|dall-e|image|audio/i.test(n));
  for (const pattern of PROVIDERS[id]?.models ?? []) {
    // Newest version first, by the numbers in the name.
    const found = names.filter((n) => pattern.test(n)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];
    if (found) return found;
  }
  return names[0] ?? '';
}

/** The question for For You. Only public titles, genres and statuses go into it. Result: { prompt, candidates }. */
export function pickPrompt(entries, suggestions) {
  const read = entries.filter((e) => !e.private && e.trashedAt == null)
    .sort((a, b) => (b.chapter ?? 0) - (a.chapter ?? 0)).slice(0, 50)
    .map((e) => `- ${e.title} (${e.status}, ch ${e.chapter}${e.genres?.length ? `; ${e.genres.slice(0, 5).join(', ')}` : ''})`);
  const candidates = suggestions.slice(0, 30);
  const list = candidates.map((s, i) => `${i + 1}. ${s.title} (${(s.genres ?? []).slice(0, 8).join(', ')})`);
  const prompt = 'You recommend manga, manhwa and manhua. The reader\'s library:\n' + read.join('\n')
    + '\n\nNew series to choose from:\n' + list.join('\n')
    + '\n\nPick the 12 this reader is most likely to enjoy, best first. Use only numbers from the list. '
    + 'Answer with JSON only: {"picks":[{"n":1,"why":"one short plain sentence"}]}';
  return { prompt, candidates };
}

/** Reads the answer. Result: the chosen candidates in order, each with the AI's reason; [] when unreadable. */
export function readPicks(answer, candidates) {
  const text = String(answer ?? '');
  const from = text.indexOf('{');
  const to = text.lastIndexOf('}');
  if (from < 0 || to <= from) return [];
  let data;
  try { data = JSON.parse(text.slice(from, to + 1)); } catch { return []; }
  const seen = new Set();
  const out = [];
  for (const pick of Array.isArray(data?.picks) ? data.picks : []) {
    const item = candidates[Number(pick?.n) - 1];
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push({ id: item.id, why: String(pick.why ?? '').slice(0, 160) });
  }
  return out;
}
