import { getDirectionLangs, type Direction } from '../types.ts';

export function resolveDeepLEndpoint(apiKey: string): string {
  return apiKey.trim().endsWith(':fx')
    ? 'https://api-free.deepl.com/v2/translate'
    : 'https://api.deepl.com/v2/translate';
}

export async function translateWithDeepL(
  text: string,
  direction: Direction,
  apiKey: string,
  signal?: AbortSignal,
): Promise<string> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('DeepL API key is not configured.');
  }

  const langs = getDirectionLangs(direction);
  const response = await fetch(resolveDeepLEndpoint(key), {
    method: 'POST',
    headers: {
      Authorization: `DeepL-Auth-Key ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      text: [text],
      source_lang: langs.deeplSource,
      target_lang: langs.deeplTarget,
    }),
    signal,
  });

  if (!response.ok) {
    if (response.status === 403) {
      throw new Error('DeepL: invalid API key or access denied (403).');
    }
    if (response.status === 456) {
      throw new Error('DeepL: monthly character quota exceeded (456).');
    }
    if (response.status === 429) {
      throw new Error('DeepL: rate limit reached (429).');
    }
    throw new Error(`DeepL HTTP error ${response.status}.`);
  }

  const data = (await response.json()) as {
    translations?: Array<{ text?: string }>;
  };
  const translated = data.translations?.[0]?.text?.trim();
  if (!translated) {
    throw new Error('DeepL returned an empty translation.');
  }
  return translated;
}
