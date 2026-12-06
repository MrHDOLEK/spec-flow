export const LANGUAGES = ['en', 'pl'] as const;
export type Language = (typeof LANGUAGES)[number];

export type LanguageSettings = { owner: Language; record: Language; knowledge: Language };

export function ownerLineMarker(language: Language): string {
  return `*${language}:*`;
}

export type OwnerLanguageLine = { language: Language; text: string };
