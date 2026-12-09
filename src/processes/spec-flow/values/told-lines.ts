import { createHash } from 'node:crypto';

export const OWNER_TOLD = 'owner told: ';
export const OWNER_TOLD_DELIVERED = 'owner told delivered: ';

export const TOLD_INTRO = 'Words from the owner during your work. They steer the work and answer no question; answers come only through ask_owner:';

export const OWNER_KEY_MARK = '@';

const HASH_LENGTH = 12;

export function toldHash(owner: string, words: string): string {
  return createHash('sha256').update(`${owner}\n${words}`).digest('hex').slice(0, HASH_LENGTH);
}

export function toldLine(owner: string, note: string, words: string): string {
  const keyed = owner !== note || words.startsWith(OWNER_KEY_MARK);
  return keyed ? `${OWNER_TOLD}${OWNER_KEY_MARK}${owner} ${words}` : `${OWNER_TOLD}${words}`;
}
