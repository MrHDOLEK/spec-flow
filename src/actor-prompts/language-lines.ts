import { type Language, type LanguageSettings, ownerLineMarker } from '../flow-contracts/owner-language.ts';

const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', pl: 'Polish' };

export const LANGUAGES_HEADING = '# Languages';

function questionLines(owner: Language, record: Language): string[] {
  const recordName = LANGUAGE_NAMES[record];
  if (owner === record) return [`- Write each question to the owner and the label of each option in ${recordName}.`];
  const ownerName = LANGUAGE_NAMES[owner];
  return [
    `- Write each question to the owner in ${recordName}. The owner reads ${ownerName}. Under each question, add one line that starts with \`${ownerLineMarker(owner)}\` and holds the question in ${ownerName}.`,
    `- Write the label of each option in both languages: first in ${recordName}, then \` / \` and the label in ${ownerName}.`,
  ];
}

export function languageLines(settings: LanguageSettings): string[] {
  return [
    `- Write the record in ${LANGUAGE_NAMES[settings.record]}: the sections of your note, the summary, the spec and the ADR.`,
    `- Write a knowledge page in ${LANGUAGE_NAMES[settings.knowledge]}.`,
    ...questionLines(settings.owner, settings.record),
    '- Keep the flow markers in English in every language: the section headings, `**Answer:** —` and the words of a log line, such as *work written*.',
    '- Keep the words of the owner in the language that the owner typed them in.',
    '- Write commit titles, branch names, PR text, code and identifiers in English.',
  ];
}
