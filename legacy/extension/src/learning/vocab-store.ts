import type { EntryCategory } from './dictionary.ts';

export interface SavedVocabItem {
  id: string;
  word: string;
  reading: string;
  romaji: string;
  meaning: string;
  category: EntryCategory;
  note?: string;
  jlpt?: string;
  exampleSentence: string;
  sourceUrl?: string;
  savedAt: number;
  reviewCount: number;
}

const VOCAB_KEY = 'holoyomiVocabDeck';

export async function loadVocabDeck(): Promise<SavedVocabItem[]> {
  const data = await chrome.storage.local.get(VOCAB_KEY);
  const items = data[VOCAB_KEY];
  return Array.isArray(items) ? (items as SavedVocabItem[]) : [];
}

export async function saveVocabItem(
  item: Omit<SavedVocabItem, 'id' | 'savedAt' | 'reviewCount'>,
): Promise<SavedVocabItem[]> {
  const deck = await loadVocabDeck();
  const id = item.word.trim();
  const existingIdx = deck.findIndex((entry) => entry.id === id);

  const nextItem: SavedVocabItem = {
    ...item,
    id,
    savedAt: Date.now(),
    reviewCount: existingIdx >= 0 ? deck[existingIdx].reviewCount : 0,
  };

  if (existingIdx >= 0) {
    deck[existingIdx] = nextItem;
  } else {
    deck.unshift(nextItem);
  }

  await chrome.storage.local.set({ [VOCAB_KEY]: deck });
  return deck;
}

export async function removeVocabItem(id: string): Promise<SavedVocabItem[]> {
  const deck = (await loadVocabDeck()).filter((entry) => entry.id !== id);
  await chrome.storage.local.set({ [VOCAB_KEY]: deck });
  return deck;
}

export async function markVocabReviewed(id: string): Promise<SavedVocabItem[]> {
  const deck = await loadVocabDeck();
  const target = deck.find((entry) => entry.id === id);
  if (target) {
    target.reviewCount += 1;
    await chrome.storage.local.set({ [VOCAB_KEY]: deck });
  }
  return deck;
}

function escapeCsvCell(value: string): string {
  const clean = value.replace(/\r?\n/g, ' ');
  if (/[",]/.test(clean)) {
    return `"${clean.replace(/"/g, '""')}"`;
  }
  return clean;
}

/**
 * Exports saved vocabulary into an Anki-ready UTF-8 CSV string.
 * Columns: Word, Reading, Meaning, Category/Note, Example Sentence, Source URL
 */
export function exportVocabToAnkiCsv(deck: SavedVocabItem[]): string {
  const header = ['Word', 'Reading', 'Meaning', 'Note', 'Example', 'SourceURL'].join(',');
  const rows = deck.map((item) => {
    const readingCombined = [item.reading, item.romaji ? `(${item.romaji})` : '']
      .filter(Boolean)
      .join(' ');
    const noteCombined = [item.jlpt ? `[${item.jlpt}]` : '', item.category, item.note ?? '']
      .filter(Boolean)
      .join(' · ');
    return [
      escapeCsvCell(item.word),
      escapeCsvCell(readingCombined),
      escapeCsvCell(item.meaning),
      escapeCsvCell(noteCombined),
      escapeCsvCell(item.exampleSentence),
      escapeCsvCell(item.sourceUrl ?? ''),
    ].join(',');
  });
  return [header, ...rows].join('\n');
}
