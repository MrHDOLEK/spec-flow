export const RUN_NAME_LIMIT = 40;

export const TITLE_SEPARATOR = ' · ';

const SEPARATOR_CHARACTER = TITLE_SEPARATOR.trim();

const CONTROL_OR_FORMAT = /[\p{Cc}\p{Cf}]/u;

export const SECRET_NAME_REASON = 'holds a secret value';

export type RunNameCheck = { name: string } | { refusal: string };

export function runNameOf(words: string): RunNameCheck {
  const name = words.trim();
  if (name === '') return { refusal: 'empty' };
  if ([...name].length > RUN_NAME_LIMIT) return { refusal: `longer than ${RUN_NAME_LIMIT} characters` };
  if (CONTROL_OR_FORMAT.test(name)) return { refusal: 'holds a control or format character' };
  if (name.includes(SEPARATOR_CHARACTER)) return { refusal: `holds ${SEPARATOR_CHARACTER}` };
  return { name };
}

export function runTitle(specId: string, runName?: string): string {
  return runName === undefined ? specId : `${specId}${TITLE_SEPARATOR}${runName}`;
}

export function paneTitle(role: string, specId: string, runName?: string): string {
  return `${role}${TITLE_SEPARATOR}${runTitle(specId, runName)}`;
}
