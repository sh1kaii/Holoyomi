import type { LexiconEntry } from '../types.ts';

export interface WordToken {
  text: string;
  isWord: boolean;
  entry?: LexiconEntry;
}

const JAPANESE_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/;
const KANJI_RE = /[\u3400-\u4dbf\u4e00-\u9fff]/;
const ALPHA_WORD_RE = /[A-Za-z0-9]/;

const jaSegmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter('ja', { granularity: 'word' })
    : null;

export function hasKanji(text: string): boolean {
  return KANJI_RE.test(text);
}

export function chipCategoryClass(category?: string): string {
  switch (category) {
    case 'slang':
      return 'chip-slang';
    case 'vtuber':
      return 'chip-vtuber';
    case 'stream':
      return 'chip-stream';
    case 'grammar':
      return 'chip-grammar';
    case 'vocab':
    case 'expression':
      return 'chip-vocab';
    default:
      return 'chip-plain';
  }
}

export function buildLexiconIndex(entries: LexiconEntry[]): {
  map: Map<string, LexiconEntry>;
  sortedKeys: string[];
} {
  const map = new Map<string, LexiconEntry>();
  for (const entry of entries) {
    map.set(entry.surface, entry);
    if (entry.aliases) {
      for (const alias of entry.aliases) {
        map.set(alias, entry);
      }
    }
  }
  const sortedKeys = Array.from(map.keys()).sort((a, b) => b.length - a.length);
  return { map, sortedKeys };
}

export function tokenizeWithLexicon(
  text: string,
  index: { map: Map<string, LexiconEntry>; sortedKeys: string[] },
): WordToken[] {
  if (!text) return [];
  const tokens: WordToken[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    let matchedKey: string | null = null;
    for (const key of index.sortedKeys) {
      if (key.length === 1 && key === 'w') {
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
        entry: index.map.get(matchedKey),
      });
      cursor += matchedKey.length;
      continue;
    }

    const start = cursor;
    cursor++;
    while (cursor < text.length) {
      let upcoming = false;
      for (const key of index.sortedKeys) {
        if (key.length === 1 && key === 'w') {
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
          entry: isWord ? index.map.get(seg.segment) : undefined,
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

export function formatTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function buildQuizQuestions(words: { id: string; word: string; reading: string; meaning: string }[]) {
  if (words.length < 2) return [];
  return words.slice(0, 6).map((target) => {
    const distractors = words
      .filter((w) => w.id !== target.id)
      .sort(() => Math.random() - 0.5)
      .slice(0, 3)
      .map((w) => w.meaning);
    const options = [target.meaning, ...distractors].sort(() => Math.random() - 0.5);
    return {
      target,
      options,
    };
  });
}
