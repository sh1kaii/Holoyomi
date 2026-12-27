import { getDirectionLangs, type Direction } from '../types.ts';

interface ChromeTranslatorInstance {
  translate(input: string): Promise<string>;
  destroy?: () => void;
}

interface ChromeTranslatorAPI {
  availability?: (opts: { sourceLanguage: string; targetLanguage: string }) => Promise<string>;
  create(opts: { sourceLanguage: string; targetLanguage: string }): Promise<ChromeTranslatorInstance>;
}

const builtInTranslators = new Map<string, ChromeTranslatorInstance>();

/**
 * Tries Chrome's built-in on-device Translator API when available and already ready.
 * Never throws—returns null so callers can seamlessly fall back to free web translation.
 */
async function tryChromeBuiltInTranslator(
  text: string,
  direction: Direction,
): Promise<string | null> {
  const api = (globalThis as { Translator?: ChromeTranslatorAPI }).Translator;
  if (!api || typeof api.create !== 'function') return null;

  const { sourceCode, targetCode } = getDirectionLangs(direction);
  try {
    let instance = builtInTranslators.get(direction);
    if (!instance) {
      if (typeof api.availability === 'function') {
        const avail = await api.availability({
          sourceLanguage: sourceCode,
          targetLanguage: targetCode,
        });
        if (avail === 'unavailable') return null;
      }
      instance = await api.create({
        sourceLanguage: sourceCode,
        targetLanguage: targetCode,
      });
      builtInTranslators.set(direction, instance);
    }
    const result = (await instance.translate(text)).trim();
    return result || null;
  } catch {
    return null;
  }
}

export function parseGoogleTranslateResponse(data: unknown): string {
  if (!Array.isArray(data) || !Array.isArray(data[0])) return '';
  const parts: string[] = [];
  for (const segment of data[0]) {
    if (Array.isArray(segment) && typeof segment[0] === 'string') {
      parts.push(segment[0]);
    }
  }
  return parts.join('').trim();
}

/**
 * Zero-key automatic translation:
 * 1) Uses Chrome's built-in on-device Translator API when supported.
 * 2) Falls back automatically to Google Translate's public web endpoint (zero API key).
 */
export async function translateAutoFree(
  text: string,
  direction: Direction,
  signal?: AbortSignal,
): Promise<string> {
  const builtIn = await tryChromeBuiltInTranslator(text, direction);
  if (builtIn) return builtIn;

  const { sourceCode, targetCode } = getDirectionLangs(direction);
  const url =
    `https://translate.googleapis.com/translate_a/single` +
    `?client=gtx&sl=${encodeURIComponent(sourceCode)}&tl=${encodeURIComponent(targetCode)}&dt=t&q=${encodeURIComponent(text)}`;

  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`Free translation unavailable (HTTP ${response.status}).`);
  }

  const data = (await response.json()) as unknown;
  const translated = parseGoogleTranslateResponse(data);
  if (!translated) {
    throw new Error('Free translator returned an empty result.');
  }
  return translated;
}
