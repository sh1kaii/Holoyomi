import { getDirectionLangs, type Direction } from '../types.ts';

function normalizeChatEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '') || 'https://api.openai.com/v1';
  if (trimmed.endsWith('/chat/completions')) {
    return trimmed;
  }
  return `${trimmed}/chat/completions`;
}

export async function translateWithOpenAI(
  text: string,
  direction: Direction,
  apiKey: string,
  baseUrl: string,
  model: string,
  glossaryHint: string,
  signal?: AbortSignal,
): Promise<string> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('OpenAI-compatible translator API key is not configured.');
  }

  const langs = getDirectionLangs(direction);
  const endpoint = normalizeChatEndpoint(baseUrl);
  const modelId = model.trim() || 'gpt-4o-mini';

  const systemPrompt = [
    `Translate live VTuber stream speech from ${langs.sourceLabel} to natural ${langs.targetLabel}.`,
    'Output ONLY the translation with no quotes, notes, romaji, or explanations.',
    'Keep lines concise and readable as subtitles.',
    glossaryHint.trim() ? `Additional context: ${glossaryHint.trim()}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: modelId,
      temperature: 0.2,
      max_tokens: 256,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: text },
      ],
    }),
    signal,
  });

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error(`OpenAI translator: invalid API key (${response.status}).`);
    }
    if (response.status === 429) {
      throw new Error('OpenAI translator: rate limit reached (429).');
    }
    throw new Error(`OpenAI translator HTTP error ${response.status}.`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const translated = data.choices?.[0]?.message?.content?.trim();
  if (!translated) {
    throw new Error('OpenAI translator returned an empty translation.');
  }
  return translated;
}
