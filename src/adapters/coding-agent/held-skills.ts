import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const SKILL_FILE = 'SKILL.md';
const TOOL_SKILLS = ['.claude', 'skills'];
const HOME_SKILLS = ['skills'];

function skillsIn(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter((name) => existsSync(join(folder, name, SKILL_FILE)));
}

export function heldSkills(skillsFolder: string, claudeHome: string): string[] {
  return [...new Set([...skillsIn(join(skillsFolder, ...TOOL_SKILLS)), ...skillsIn(join(claudeHome, ...HOME_SKILLS))])];
}
