import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FLOW_SERVER_NAME } from '../../processes/spec-flow/values/index.ts';
import { BRIEFS_FOLDER, briefPath } from '../../actor-operations/brief-files.ts';
import { ACTOR_NAMES } from './configuration-schema.ts';
import { actorProfile, loadConfiguration } from './run-configuration.ts';
import { INSTALL_ROOT } from '../../lib/install-root/index.ts';

const REPOSITORY = INSTALL_ROOT;

const BRIEF_NEEDS: { phrase: RegExp; tools: string[] }[] = [
  { phrase: /\bwrite\b[^.\n]*\bwith your file tools\b/i, tools: ['Edit', 'Write'] },
  { phrase: /\bwith your file tools\b/i, tools: ['Read', 'Grep', 'Glob'] },
  { phrase: /\bthe shell\b|references\/shell\.md/, tools: ['Bash'] },
  { phrase: /\bagents in parallel\b/i, tools: ['Agent'] },
  { phrase: /\bfrom a run\b/i, tools: ['Bash'] },
  { phrase: /\bsearch the upstream tracker\b/i, tools: ['WebSearch', 'WebFetch'] },
];

const READ_ONLY_COMMAND = /^Bash\((git (log|show|diff|status)|ls|cat|head|rg|grep|gh (issue|pr) (list|view)|gh search issues) [^>|;&`$]*\)$/;

function defaults() {
  return loadConfiguration({ home: join(REPOSITORY, 'no-home'), cwd: '/', env: {} }).configuration;
}

describe('config profiles', () => {
  it('config: each brief has a profile, and each tool its brief needs is in that profile', () => {
    const briefs = readdirSync(join(REPOSITORY, BRIEFS_FOLDER)).map((file) => file.replace(/\.md$/, ''));
    expect([...ACTOR_NAMES].sort()).toEqual(briefs.sort());
    const configuration = defaults();
    const missing = ACTOR_NAMES.flatMap((actor) => {
      const brief = readFileSync(briefPath(REPOSITORY, actor), 'utf8');
      const { tools } = actorProfile(configuration, actor);
      return BRIEF_NEEDS.filter(({ phrase }) => phrase.test(brief)).flatMap(({ phrase, tools: needed }) =>
        needed.filter((tool) => !tools.includes(tool)).map((tool) => `${actor}: ${tool} for ${phrase.source}`),
      );
    });
    expect(missing).toEqual([]);
  });

  it('config: every phrase of the brief map matches some brief', () => {
    const briefs = ACTOR_NAMES.map((actor) => readFileSync(briefPath(REPOSITORY, actor), 'utf8'));
    const unused = BRIEF_NEEDS.filter(({ phrase }) => !briefs.some((brief) => phrase.test(brief))).map(({ phrase }) => phrase.source);
    expect(unused).toEqual([]);
  });

  it("config: the analyst's Bash allow list holds read-only commands", () => {
    const { allow, tools } = actorProfile(defaults(), 'analyst');
    expect(tools).toEqual(expect.arrayContaining(['Bash', 'WebSearch', 'WebFetch']));
    expect(allow.length).toBeGreaterThan(0);
    expect(allow.filter((rule) => !READ_ONLY_COMMAND.test(rule))).toEqual([]);
  });

  it("config: every profile lists the launch's flow server", () => {
    const configuration = defaults();
    const without = ACTOR_NAMES.filter((actor) => !actorProfile(configuration, actor).mcpServers.includes(FLOW_SERVER_NAME));
    expect(without).toEqual([]);
  });
});
