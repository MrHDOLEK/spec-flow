import { LANGUAGE_NAMES, type Language } from '../../../core/process-engine/values/index.ts';

export type LanguageSettings = { owner: Language; record: Language; knowledge: Language };

export const LANGUAGES_HEADING = '# Languages';

function questionLines(owner: Language, record: Language): string[] {
  const recordName = LANGUAGE_NAMES[record];
  if (owner === record) return [`- Write each question to the owner and the label of each option in ${recordName}.`];
  const ownerName = LANGUAGE_NAMES[owner];
  return [
    `- Write each question in your ## Clarify, and the label and the description of each option, in ${recordName} only.`,
    `- The owner reads ${ownerName}. In \`ask_owner\`, give each question in ${ownerName} as \`ownerText\`, the label of each option as \`ownerLabel\` and its description as \`ownerDescription\`. The run shows them only in the terminal and writes none of them into the note.`,
  ];
}

function sessionLine(owner: Language): string {
  return `- Write the free text of your session in ${LANGUAGE_NAMES[owner]}, because the owner reads it in the terminal. What you write through the vault tools keeps the languages above.`;
}

export function languageLines(settings: LanguageSettings): string[] {
  return [
    `- Write the record in ${LANGUAGE_NAMES[settings.record]}: the sections of your note, the summary, the spec and the ADR.`,
    `- Write a knowledge page in ${LANGUAGE_NAMES[settings.knowledge]}.`,
    ...questionLines(settings.owner, settings.record),
    sessionLine(settings.owner),
    '- Keep the flow markers in English in every language: the section headings, `**Answer:** —` and the words of a log line, such as *work written*.',
    '- Keep the words of the owner in the language that the owner typed them in.',
    '- Write commit titles, branch names, PR text, code and identifiers in English.',
  ];
}
