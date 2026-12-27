import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildDeepgramUrl } from '../stt/deepgram.ts';
import { resolveDeepLEndpoint } from '../translation/deepl.ts';
import { getDirectionLangs } from '../types.ts';

describe('Provider helpers', () => {
  it('selects DeepL free vs pro endpoint from key suffix', () => {
    assert.equal(resolveDeepLEndpoint('abc123:fx'), 'https://api-free.deepl.com/v2/translate');
    assert.equal(resolveDeepLEndpoint('abc123'), 'https://api.deepl.com/v2/translate');
  });

  it('builds Deepgram streaming URL with direction language & model', () => {
    const jaUrl = new URL(buildDeepgramUrl('nova-3', 'ja-en'));
    assert.equal(jaUrl.searchParams.get('language'), 'ja');
    assert.equal(jaUrl.searchParams.get('model'), 'nova-3');
    assert.equal(jaUrl.searchParams.get('encoding'), 'linear16');

    const enUrl = new URL(buildDeepgramUrl('nova-2', 'en-ja'));
    assert.equal(enUrl.searchParams.get('language'), 'en');
    assert.equal(enUrl.searchParams.get('model'), 'nova-2');
  });

  it('maps bidirectional languages accurately', () => {
    assert.equal(getDirectionLangs('ja-en').deeplSource, 'JA');
    assert.equal(getDirectionLangs('ja-en').deeplTarget, 'EN-US');
    assert.equal(getDirectionLangs('en-ja').deeplSource, 'EN');
    assert.equal(getDirectionLangs('en-ja').deeplTarget, 'JA');
  });
});
