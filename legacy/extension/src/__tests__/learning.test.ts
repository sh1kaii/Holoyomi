import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { lookupLocalEntry } from '../learning/dictionary.ts';
import {
  containsJapanese,
  extractSlangHighlights,
  tokenizeSentence,
} from '../learning/tokenizer.ts';
import { exportVocabToAnkiCsv } from '../learning/vocab-store.ts';
import { parseGoogleTranslateResponse } from '../translation/auto-free.ts';

describe('Japanese Learning Engine', () => {
  it('detects Japanese text and finds VTuber slang aliases', () => {
    assert.equal(containsJapanese('今のてぇてぇすぎた草'), true);
    assert.equal(containsJapanese('Hello chat!'), false);

    assert.equal(lookupLocalEntry('尊い')?.surface, 'てぇてぇ');
    assert.equal(lookupLocalEntry('ｗｗｗ')?.surface, '草');
    assert.equal(lookupLocalEntry('お疲れ様')?.reading, 'おつかれさま');
  });

  it('keeps multi-character slang intact while avoiding false single-letter w matches', () => {
    const tokens = tokenizeSentence('今のてぇてぇすぎた草');
    const surfaces = tokens.map((t) => t.text);
    assert.ok(surfaces.includes('てぇてぇ'));
    assert.ok(surfaces.includes('草'));

    const english = tokenizeSentence('watch this stream');
    assert.equal(english.some((t) => t.entry?.surface === '草'), false);

    const highlights = extractSlangHighlights('てぇてぇ！草！推し助かる！');
    const found = highlights.map((h) => h.surface);
    assert.deepEqual(found, ['てぇてぇ', '草', '推し', '助かる']);
    // 推し is also matched in full sentence:
    const full = extractSlangHighlights('最推しの配信で草');
    assert.deepEqual(full.map((h) => h.surface), ['最推し', '配信', '草']);
  });

  it('exports saved vocabulary to valid Anki CSV with escaping', () => {
    const csv = exportVocabToAnkiCsv([
      {
        id: '草',
        word: '草',
        reading: 'くさ',
        romaji: 'kusa',
        meaning: 'LOL, hilarious ("grass")',
        category: 'slang',
        note: 'From www looking like grass',
        exampleSentence: 'それ草',
        sourceUrl: 'https://www.youtube.com/watch?v=test',
        savedAt: 1,
        reviewCount: 0,
      },
    ]);
    const lines = csv.split('\n');
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^Word,Reading,Meaning,Note,Example,SourceURL$/);
    assert.match(lines[1], /^草,くさ \(kusa\),"LOL, hilarious \(""grass""\)"/);
  });

  it('parses Google Translate zero-key response segments', () => {
    const sample = [
      [
        ['Hello everyone! ', 'みんなこんにちは！'],
        ['Thanks for watching!', '見てくれてありがとう！'],
      ],
    ];
    assert.equal(
      parseGoogleTranslateResponse(sample),
      'Hello everyone! Thanks for watching!',
    );
    assert.equal(parseGoogleTranslateResponse({}), '');
  });
});
