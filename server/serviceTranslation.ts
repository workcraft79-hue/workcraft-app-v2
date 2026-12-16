import { GoogleGenAI, Type } from '@google/genai';

export interface ServiceNameTranslations {
  ur: string;
  ar: string;
  roman_ur: string;
}

export interface TranslatableService {
  id?: string;
  name: string;
  translations?: Partial<Record<string, string>>;
}

export type ServiceNameTranslator = (names: string[]) => Promise<Record<string, ServiceNameTranslations>>;

/** Kept well under the 30 second function limit so a slow translation never blocks a save. */
export const SERVICE_TRANSLATION_TIMEOUT_MS = 6000;

const ARABIC_SCRIPT = /[\u0600-\u06FF]/;
const LATIN_LETTER = /[A-Za-z]/;

/** True for names typed in English letters. Names typed in Urdu or Arabic script are left as they are. */
export function isLatinServiceName(name: string): boolean {
  return LATIN_LETTER.test(name) && !ARABIC_SCRIPT.test(name);
}

/** Urdu and Arabic must be in Arabic script, Roman Urdu must be in English letters. */
export function isValidServiceTranslation(
  t: Partial<ServiceNameTranslations> | undefined
): t is ServiceNameTranslations {
  return (
    !!t &&
    typeof t.ur === 'string' &&
    ARABIC_SCRIPT.test(t.ur) &&
    !LATIN_LETTER.test(t.ur) &&
    typeof t.ar === 'string' &&
    ARABIC_SCRIPT.test(t.ar) &&
    !LATIN_LETTER.test(t.ar) &&
    typeof t.roman_ur === 'string' &&
    LATIN_LETTER.test(t.roman_ur) &&
    !ARABIC_SCRIPT.test(t.roman_ur)
  );
}

/**
 * Makes sure every service has Urdu, Arabic and Roman Urdu names after the owner saves.
 * - Earlier good translations are kept when the name did not change.
 * - Names the built-in word list already covers are skipped.
 * - Only names that still need it are sent to the translator, in one call.
 * - If translation fails, the English name stays and the next save tries again. It never throws.
 */
export async function attachServiceTranslations<T extends TranslatableService>(
  services: T[],
  previous: readonly TranslatableService[],
  options: {
    hasDictionaryTranslation: (name: string) => boolean;
    translate?: ServiceNameTranslator;
  }
): Promise<void> {
  const need: T[] = [];
  for (const svc of services) {
    const name = (svc.name || '').trim();
    if (!name) continue;
    const prev = previous.find(
      (p) => (svc.id && p.id === svc.id) || (p.name || '').trim().toLowerCase() === name.toLowerCase()
    );
    const sameName = !!prev && (prev.name || '').trim().toLowerCase() === name.toLowerCase();
    if (sameName && prev?.translations && !svc.translations) {
      (svc as TranslatableService).translations = { ...prev.translations };
    }
    if (!isLatinServiceName(name) || options.hasDictionaryTranslation(name)) continue;
    const t = svc.translations;
    const done = !!t && isValidServiceTranslation({ ur: t.ur, ar: t.ar, roman_ur: t.roman_ur });
    if (!done) need.push(svc);
  }
  if (need.length === 0) return;

  const translate = options.translate ?? translateServiceNamesWithGemini;
  let result: Record<string, ServiceNameTranslations> = {};
  try {
    result = await translate(Array.from(new Set(need.map((s) => s.name.trim()))));
  } catch (err) {
    console.warn('Service translation skipped (will retry on next save):', err);
    return;
  }
  for (const svc of need) {
    const name = svc.name.trim();
    const t = result[name];
    if (isValidServiceTranslation(t)) {
      (svc as TranslatableService).translations = {
        ...(svc.translations || {}),
        en: name,
        ur: t.ur.trim(),
        ar: t.ar.trim(),
        roman_ur: t.roman_ur.trim(),
      };
    }
  }
}

/** One Gemini call for all new names. Returns an empty object when there is no key or no answer. */
export async function translateServiceNamesWithGemini(
  names: string[]
): Promise<Record<string, ServiceNameTranslations>> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const list = names.map((n) => n.trim()).filter(Boolean).slice(0, 30);
  if (!apiKey || list.length === 0) return {};

  const ai = new GoogleGenAI({ apiKey, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } });
  const model = (process.env.GEMINI_SERVICE_MODEL || 'gemini-3.5-flash-lite').trim();
  const prompt =
    'You translate hair salon, barber shop and beauty parlour service names for customers in Pakistan and the Gulf. ' +
    'For each English service name return: ur (natural everyday Urdu in Urdu script), ar (natural Arabic in Arabic script), ' +
    'roman_ur (the Urdu name written in English letters as Pakistanis type it on WhatsApp). ' +
    'Write EVERY word of ur and ar in Arabic script, including letters and abbreviations like QA or VIP, spelled as they are pronounced. '+
    'Keep the meaning of the service. Return JSON only, an array with one object per input name, ' +
    'each with the fields en (the input name unchanged), ur, ar, roman_ur.\n' +
    JSON.stringify(list);

  const call = ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            en: { type: Type.STRING },
            ur: { type: Type.STRING },
            ar: { type: Type.STRING },
            roman_ur: { type: Type.STRING },
          },
          required: ['en', 'ur', 'ar', 'roman_ur'],
        },
      },
    },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('translation timeout')), SERVICE_TRANSLATION_TIMEOUT_MS);
  });
  try {
    const response = await Promise.race([call, timeout]);
    const rows = JSON.parse((response.text || '[]').replace(/```json|```/g, '').trim());
    const out: Record<string, ServiceNameTranslations> = {};
    if (Array.isArray(rows)) {
      for (const row of rows) {
        const en = typeof row?.en === 'string' ? row.en.trim() : '';
        if (en && isValidServiceTranslation(row)) {
          out[en] = { ur: row.ur, ar: row.ar, roman_ur: row.roman_ur };
        }
      }
    }
    return out;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
