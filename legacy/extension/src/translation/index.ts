import type { Direction, HoloyomiSettings } from '../types.ts';
import { translateAutoFree } from './auto-free.ts';
import { LruCache, makeTranslationCacheKey } from './cache.ts';
import { translateWithDeepL } from './deepl.ts';
import { translateWithGemini } from './gemini.ts';
import { translateWithOpenAI } from './openai.ts';

const translationCache = new LruCache<string>(500);

export function clearTranslationCache(): void {
  translationCache.clear();
}

export async function translateText(
  rawText: string,
  settings: HoloyomiSettings,
  options?: {
    direction?: Direction;
    skipCache?: boolean;
    timeoutMs?: number;
  },
): Promise<string> {
  const text = rawText.trim();
  if (!text) return '';

  const direction = options?.direction ?? settings.direction;
  const cacheKey = makeTranslationCacheKey(settings.translatorProvider, direction, text);

  if (!options?.skipCache) {
    const cached = translationCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }
  }

  const controller = new AbortController();
  const timeoutMs = options?.timeoutMs ?? 10000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let translated: string;
    switch (settings.translatorProvider) {
      case 'free':
        translated = await translateAutoFree(text, direction, controller.signal);
        break;
      case 'deepl':
        translated = await translateWithDeepL(
          text,
          direction,
          settings.deeplApiKey,
          controller.signal,
        );
        break;
      case 'gemini':
        translated = await translateWithGemini(
          text,
          direction,
          settings.geminiApiKey,
          settings.geminiModel,
          settings.vtuberGlossaryHint,
          controller.signal,
        );
        break;
      case 'openai':
        translated = await translateWithOpenAI(
          text,
          direction,
          settings.openaiTranslatorApiKey,
          settings.openaiTranslatorBaseUrl,
          settings.openaiTranslatorModel,
          settings.vtuberGlossaryHint,
          controller.signal,
        );
        break;
    }

    translationCache.set(cacheKey, translated);
    return translated;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`Translation timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
