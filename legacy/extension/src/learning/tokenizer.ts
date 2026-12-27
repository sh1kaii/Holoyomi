import {
  SORTED_LEXICON_KEYS,
  lookupLocalEntry,
  type LexiconEntry,
} from './dictionary.ts';

export interface WordToken {
  text: string;
  isWord: boolean;
  entry?: LexiconEntry;
}

const JAPANESE_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/;
const ALPHA_WORD_RE = /[A-Za-z0-9]/;

// Native Chromium word segmenter (0 KB download!)
const jaSegmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter('ja', { granularity: 'word' })
    : null;

export function containsJapanese(text: string): boolean {
  return JAPANESE_CHAR_RE.test(text);
}

/**
 * Tokenizes a subtitle sentence into interactive clickable segments.
 * 1) Greedily matches curated VTuber/stream slang phrases first (so multi-word
 *    slang like お疲れ様 or てぇてぇ stays intact as a single highlighted chip).
 * 2) Splits remaining spans with Intl.Segmenter('ja', { granularity: 'word' }).
 */
export function tokenizeSentence(text: string): WordToken[] {
  if (!text) return [];
  const tokens: WordToken[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    let matchedKey: string | null = null;
    for (const key of SORTED_LEXICON_KEYS) {
      if (key.length <= 1 && key === 'w') {
        // Avoid highlighting random single English 'w' inside words like "watch"
        const prev = text[cursor - 1] ?? '';
        const next = text[cursor + 1] ?? '';
        if (ALPHA_WORD_RE.test(prev) || ALPHA_WORD_RE.test(next)) continue;
      }
      if (text.startsWith(key, cursor)) {
        matchedKey = key;
        break;
      }
    }

    if (matchedKey) {
      tokens.push({
        text: matchedKey,
        isWord: true,
        entry: lookupLocalEntry(matchedKey),
      });
      cursor += matchedKey.length;
      continue;
    }

    // Collect characters until the next known lexicon match
    const start = cursor;
    cursor++;
    while (cursor < text.length) {
      let upcoming = false;
      for (const key of SORTED_LEXICON_KEYS) {
        if (key.length <= 1 && key === 'w') {
          const prev = text[cursor - 1] ?? '';
          const next = text[cursor + 1] ?? '';
          if (ALPHA_WORD_RE.test(prev) || ALPHA_WORD_RE.test(next)) continue;
        }
        if (text.startsWith(key, cursor)) {
          upcoming = true;
          break;
        }
      }
      if (upcoming) break;
      cursor++;
    }

    const chunk = text.slice(start, cursor);
    if (jaSegmenter) {
      for (const seg of jaSegmenter.segment(chunk)) {
        const isWord = Boolean(seg.isWordLike) || JAPANESE_CHAR_RE.test(seg.segment);
        tokens.push({
          text: seg.segment,
          isWord,
          entry: isWord ? lookupLocalEntry(seg.segment) : undefined,
        });
      }
    } else {
      tokens.push({
        text: chunk,
        isWord: JAPANESE_CHAR_RE.test(chunk) || ALPHA_WORD_RE.test(chunk),
      });
    }
  }

  return tokens;
}

export function extractSlangHighlights(text: string): LexiconEntry[] {
  const seen = new Set<string>();
  const found: LexiconEntry[] = [];
  for (const token of tokenizeSentence(text)) {
    if (!token.entry) continue;
    if (
      token.entry.category === 'slang' ||
      token.entry.category === 'vtuber' ||
      token.entry.category === 'stream'
    ) {
      if (!seen.has(token.entry.surface)) {
        seen.add(token.entry.surface);
        found.push(token.entry);
      }
    }
  }
  return found;
}
