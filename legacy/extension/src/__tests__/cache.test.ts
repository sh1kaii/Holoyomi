import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LruCache, makeTranslationCacheKey } from '../translation/cache.ts';

describe('LruCache', () => {
  it('stores and retrieves entries and refreshes LRU order', () => {
    const cache = new LruCache<string>(2);
    cache.set('a', '1');
    cache.set('b', '2');
    assert.equal(cache.get('a'), '1'); // 'a' becomes most recent
    cache.set('c', '3'); // should evict 'b'
    assert.equal(cache.get('b'), undefined);
    assert.equal(cache.get('a'), '1');
    assert.equal(cache.get('c'), '3');
  });

  it('builds normalized translation cache keys', () => {
    const k1 = makeTranslationCacheKey('deepl', 'ja-en', 'こんにちは ');
    const k2 = makeTranslationCacheKey('deepl', 'ja-en', 'こんにちは');
    const k3 = makeTranslationCacheKey('deepl', 'en-ja', 'こんにちは');
    assert.equal(k1, k2);
    assert.notEqual(k1, k3);
  });
});
