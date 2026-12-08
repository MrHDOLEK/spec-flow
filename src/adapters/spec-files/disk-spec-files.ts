import { readdirSync } from 'node:fs';
import type { SpecFiles } from '../../processes/spec-flow/io/index.ts';
import { hook, resolveSpec, specCheck, vaultOpen } from './spec-resolution.ts';
import { markDedicated, worktreeWanted } from './worktree-lines.ts';

function fileNames(specRoot: string): readonly string[] {
  try {
    return readdirSync(specRoot);
  } catch {
    return [];
  }
}

export const diskSpecFiles: SpecFiles = {
  resolve: resolveSpec,
  boardCheck: specCheck,
  openTicket: vaultOpen,
  projectHook: hook,
  fileNames,
  worktreeWanted,
  markDedicated,
};
