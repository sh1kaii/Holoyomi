import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  getGlanceCue,
  shouldShowFurigana,
  sliceRingBufferSeconds,
} from '../learning/mastery.ts';
import {
  buildLexiconIndex,
  buildQuizQuestions,
  chipCategoryClass,
  formatTimestamp,
  hasKanji,
  tokenizeWithLexicon,
} from '../learning/tokenizer.ts';

const SAMPLE_DICT = [
  { surface: '草', reading: 'くさ', romaji: 'kusa', meaning: 'LOL', category: 'slang', aliases: ['w', 'ｗｗｗ'] },
  { surface: 'てぇてぇ', reading: 'てぇてぇ', romaji: 'teetee', meaning: 'Wholesome', category: 'vtuber' },
  { surface: 'すぎて', reading: 'すぎて', romaji: 'sugite', meaning: 'too much', category: 'grammar', aliases: ['すぎた'] },
  { surface: '初見', reading: 'しょけん', romaji: 'shoken', meaning: 'first-timer', category: 'stream' },
];

describe('Holoyomi Desktop learning helpers', () => {
  it('tokenizes slang and grammar chips accurately', () => {
    const idx = buildLexiconIndex(SAMPLE_DICT);
    const tokens = tokenizeWithLexicon('今のてぇてぇすぎた草', idx);
    assert.ok(tokens.some((t) => t.text === 'てぇてぇ' && t.entry?.category === 'vtuber'));
    assert.ok(tokens.some((t) => t.text === 'すぎた' && t.entry?.category === 'grammar'));
    assert.ok(tokens.some((t) => t.text === '草' && t.entry?.category === 'slang'));

    const eng = tokenizeWithLexicon('watching stream', idx);
    assert.equal(eng.some((t) => t.entry?.surface === '草'), false);
  });

  it('fades highlights and furigana for mastered known_words', () => {
    const known = new Set(['草', '初見']);
    const kusa = SAMPLE_DICT[0];
    const teetee = SAMPLE_DICT[1];
    const shoken = SAMPLE_DICT[3];

    // Mastered words fade to 'none'; unfamiliar slang stays amber; unfamiliar vocab/stream stays dotted
    assert.equal(getGlanceCue('草', kusa, known), 'none');
    assert.equal(getGlanceCue('ｗｗｗ', kusa, known), 'none'); // alias matches canonical
    assert.equal(getGlanceCue('てぇてぇ', teetee, known), 'slang');
    assert.equal(getGlanceCue('初見', shoken, new Set()), 'unfamiliar');
    assert.equal(getGlanceCue('初見', shoken, known), 'none');

    // Furigana hides for mastered words when enabled, stays on unfamiliar words
    assert.equal(shouldShowFurigana('初見', shoken, known, true, true), false);
    assert.equal(shouldShowFurigana('初見', shoken, known, true, false), true);
    assert.equal(shouldShowFurigana('初見', shoken, new Set(), true, true), true);
    assert.equal(shouldShowFurigana('てぇてぇ', teetee, new Set(), true, true), false); // reading === surface
  });

  it('slices audio ring buffer chronologically including wraparound', () => {
    // 4 Hz sample rate, capacity 8 samples (2 seconds)
    const ring = [9, 10, 3, 4, 5, 6, 7, 8];
    // Write pos 2 means chronological buffer is [3,4,5,6,7,8,9,10]
    assert.deepEqual(sliceRingBufferSeconds(ring, 2, 8, 4, 2.0), [3, 4, 5, 6, 7, 8, 9, 10]);
    assert.deepEqual(sliceRingBufferSeconds(ring, 2, 8, 4, 0.75), [8, 9, 10]);
    // Requesting more than available clamps cleanly to filled samples
    assert.deepEqual(sliceRingBufferSeconds([1, 2, 3, 0], 3, 3, 2, 10), [1, 2, 3]);
    assert.deepEqual(sliceRingBufferSeconds([], 0, 0, 16000, 5), []);
  });

  it('maps chip colors, kanji detection, and timestamps', () => {
    assert.equal(chipCategoryClass('slang'), 'chip-slang');
    assert.equal(chipCategoryClass('grammar'), 'chip-grammar');
    assert.equal(hasKanji('草'), true);
    assert.equal(hasKanji('てぇてぇ'), false);
    assert.equal(formatTimestamp(125), '02:05');
    assert.equal(formatTimestamp(3661), '1:01:01');
  });

  it('generates quiz questions with unique target options', () => {
    const questions = buildQuizQuestions([
      { id: '1', word: '草', reading: 'くさ', meaning: 'LOL' },
      { id: '2', word: '助かる', reading: 'たすかる', meaning: 'Bless' },
      { id: '3', word: '推し', reading: 'おし', meaning: 'Favorite' },
    ]);
    assert.equal(questions.length, 3);
    for (const q of questions) {
      assert.ok(q.options.includes(q.target.meaning));
    }
  });
});
