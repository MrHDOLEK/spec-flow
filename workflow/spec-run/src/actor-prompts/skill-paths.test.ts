import { existsSync, lstatSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRIEFS_FOLDER, REFERENCES_FOLDER } from '../actor-operations/brief-files.ts';
import { ACTOR_NAMES } from '../run-configuration/configuration-schema.ts';

const REPOSITORY = join(import.meta.dirname, '..', '..', '..', '..');
const SKILL_FOLDER = join(REPOSITORY, 'workflow', 'spec-flow');
const REFERENCES_LINK = join(SKILL_FOLDER, 'references');
const REFERENCES_LINK_TARGET = '../spec-run/prompts/references';
const SKILL_RELATIVE_PATH = /(?<![\w/.-])(?:briefs|references|scripts)\/[\w.-]+/g;
const BACKTICKED_FILE = /`([A-Z][A-Z_]*\.md)`/g;
const FILES_OF_OTHER_FOLDERS = new Set(['AGENT.md']);

function namedPaths(skillText: string): string[] {
  const relative = [...skillText.matchAll(SKILL_RELATIVE_PATH)].map(([path]) => path.replace(/\.$/, ''));
  const beside = [...skillText.matchAll(BACKTICKED_FILE)].map((match) => match[1] ?? '').filter((name) => !FILES_OF_OTHER_FOLDERS.has(name));
  return [...new Set([...relative, ...beside])].sort();
}

describe('skill paths', () => {
  it('skill paths: every path SKILL.md names resolves', () => {
    const paths = namedPaths(readFileSync(join(SKILL_FOLDER, 'SKILL.md'), 'utf8'));
    expect(paths).toEqual(expect.arrayContaining(['references/formats.md', 'INSTALL.md']));
    expect(paths.filter((path) => !existsSync(join(SKILL_FOLDER, path)))).toEqual([]);
  });

  it('skill paths: they resolve through a link to the skill folder, as the home holds it', () => {
    const home = mkdtempSync(join(tmpdir(), 'spec-run-skill-'));
    try {
      const linked = join(home, 'spec-flow');
      symlinkSync(SKILL_FOLDER, linked);
      const paths = namedPaths(readFileSync(join(linked, 'SKILL.md'), 'utf8'));
      expect(paths.filter((path) => !existsSync(join(linked, path)))).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('skill paths: the skill folder holds no brief, and its references link to the prompts', () => {
    expect(existsSync(join(SKILL_FOLDER, 'briefs'))).toBe(false);
    expect(lstatSync(REFERENCES_LINK).isSymbolicLink()).toBe(true);
    expect(readlinkSync(REFERENCES_LINK)).toBe(REFERENCES_LINK_TARGET);
  });

  it('skill paths: every brief and the references live in the prompts folder', () => {
    expect(BRIEFS_FOLDER).toBe('workflow/spec-run/prompts/briefs');
    expect(REFERENCES_FOLDER).toBe('workflow/spec-run/prompts/references');
    expect(ACTOR_NAMES.filter((name) => !existsSync(join(REPOSITORY, BRIEFS_FOLDER, `${name}.md`)))).toEqual([]);
    expect(lstatSync(join(REPOSITORY, REFERENCES_FOLDER)).isDirectory()).toBe(true);
  });
});
