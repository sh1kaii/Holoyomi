import { getDirectionLangs, type Direction } from '../types.ts';

function buildSystemInstruction(direction: Direction, glossaryHint: string): string {
  const langs = getDirectionLangs(direction);
  const hint = glossaryHint.trim();
  return [
    `Translate live VTuber stream speech from ${langs.sourceLabel} to natural ${langs.targetLabel}.`,
    'Output ONLY the translation with no quotes, notes, romaji, or explanations.',
    'Keep lines concise and subtitle-friendly.',
    hint ? `Additional context: ${hint}` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export async function translateWithGemini(
  text: string,
  direction: Direction,
  apiKey: string,
  model: string,
  glossaryHint: string,
  signal?: AbortSignal,
): Promise<string> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('Gemini API key is not configured.');
  }

  const modelId = model.trim() || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': key,
    },
    body: JSON.stringify({
      system_instruction: {
        parts: [{ text: buildSystemInstruction(direction, glossaryHint) }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text }],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 256,
      },
    }),
    signal,
  });

  if (!response.ok) {
    if (response.status === 400 || response.status === 403) {
      throw new Error(`Gemini: check API key or model name (${response.status}).`);
    }
    if (response.status === 429) {
      throw new Error('Gemini: rate limit reached (429).');
    }
    throw new Error(`Gemini HTTP error ${response.status}.`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  const translated = data.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? '')
    .join('')
    .trim();

  if (!translated) {
    throw new Error('Gemini returned an empty translation.');
  }
  return translated;
}
