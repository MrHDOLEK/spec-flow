export const LANGUAGES = ['en', 'pl'] as const;
export type Language = (typeof LANGUAGES)[number];

export type LanguageSettings = { owner: Language; record: Language; knowledge: Language };

export const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', pl: 'Polish' };
