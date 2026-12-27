import type { LexiconEntry } from './dictionary.ts';

interface JishoSense {
  english_definitions?: string[];
  parts_of_speech?: string[];
}

interface JishoDatum {
  slug?: string;
  jlpt?: string[];
  japanese?: Array<{ word?: string; reading?: string }>;
  senses?: JishoSense[];
}

const jishoCache = new Map<string, LexiconEntry | null>();

/**
 * Zero-key fallback dictionary lookup via Jisho.org public API.
 * Used only when a user clicks a Japanese word not already in the offline VTuber lexicon.
 */
export async function lookupJisho(word: string): Promise<LexiconEntry | null> {
  const trimmed = word.trim();
  if (!trimmed) return null;

  if (jishoCache.has(trimmed)) {
    return jishoCache.get(trimmed) ?? null;
  }

  try {
    const url = `https://jisho.org/api/v1/search/words?keyword=${encodeURIComponent(trimmed)}`;
    const response = await fetch(url);
    if (!response.ok) return null;

    const json = (await response.json()) as { data?: JishoDatum[] };
    const top = json.data?.[0];
    if (!top) {
      jishoCache.set(trimmed, null);
      return null;
    }

    const jp = top.japanese?.[0];
    const sense = top.senses?.[0];
    const meaning = sense?.english_definitions?.slice(0, 4).join(', ');
    if (!meaning) return null;

    const jlptRaw = top.jlpt?.[0];
    const jlpt = jlptRaw ? jlptRaw.replace('jlpt-', '').toUpperCase() : undefined;
    const pos = sense?.parts_of_speech?.slice(0, 2).join(', ');

    const entry: LexiconEntry = {
      surface: jp?.word ?? trimmed,
      reading: jp?.reading ?? '',
      romaji: '',
      meaning,
      category: 'vocab',
      note: pos ? `Part of speech: ${pos}` : undefined,
      jlpt,
    };

    jishoCache.set(trimmed, entry);
    return entry;
  } catch {
    return null;
  }
}
