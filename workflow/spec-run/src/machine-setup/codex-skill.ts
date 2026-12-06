import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MachineContext } from './machine-context.ts';
import { done, type PartState, type SetupPart, wanting } from './setup-part.ts';

export const CODEX_SKILL_FOLDER = '.agents/skills/spec-flow';
export const CODEX_COPY_MARKER = '.spec-run-copy';

function copyFollowingLinks(from: string, to: string): void {
  if (!statSync(from).isDirectory()) {
    copyFileSync(from, to);
    return;
  }
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from)) copyFollowingLinks(join(from, entry), join(to, entry));
}

function target(context: MachineContext): string {
  return join(context.home, CODEX_SKILL_FOLDER);
}

function found(context: MachineContext): PartState {
  const copy = target(context);
  if (!existsSync(copy)) return wanting(`missing: ${copy}`);
  if (existsSync(join(copy, CODEX_COPY_MARKER))) return done(`${copy}, copied by spec-run install`);
  return done(`kept ${copy}, made by another installer`);
}

export const codexSkillPart: SetupPart = {
  name: 'codex skill',
  check: found,
  install: (context, state) => {
    const copy = target(context);
    if (existsSync(copy) && !existsSync(join(copy, CODEX_COPY_MARKER))) return state;
    rmSync(copy, { recursive: true, force: true });
    copyFollowingLinks(join(context.repository, 'workflow', 'spec-flow'), copy);
    writeFileSync(join(copy, CODEX_COPY_MARKER), `${context.repository}\n`);
    return done(`copied to ${copy}`);
  },
};
