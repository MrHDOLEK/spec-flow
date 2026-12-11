import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const CARRIED_SKILLS = ['drawio', 'iso-24495-1', 'iso-24495-2', 'iso-24495-3', 'iso-24495-4', 'iso-24495-5', 'iso-24495-code', 'iso-24495-text-audit', 'spec-flow', 'writing-commits-and-prs'];

export function skillsIn(folder: string, skills: readonly string[] = CARRIED_SKILLS): void {
  for (const skill of skills) {
    mkdirSync(join(folder, skill), { recursive: true });
    writeFileSync(join(folder, skill, 'SKILL.md'), `---\nname: ${skill}\n---\n`);
  }
}
