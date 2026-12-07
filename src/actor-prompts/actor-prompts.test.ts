import type { Options } from '@anthropic-ai/claude-agent-sdk';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { briefPath, referencePath } from '../actor-operations/brief-files.ts';
import type { Language, LanguageSettings } from '../core/process-engine/values/index.ts';
import { ACTOR_NAMES } from '../run-configuration/configuration-schema.ts';
import { actorProfile, loadConfiguration } from '../run-configuration/run-configuration.ts';
import { languageLines } from './language-lines.ts';
import { stepMessage } from './step-message.ts';
import { BASE_PROMPT, actorSystemPrompt } from './system-prompt.ts';
import { INSTALL_ROOT } from '../lib/install-root/index.ts';

const REPOSITORY = INSTALL_ROOT;

function defaults() {
  return loadConfiguration({ home: join(REPOSITORY, 'no-home'), cwd: '/', env: {} }).configuration;
}

function settings(owner: Language, record: Language, knowledge: Language): LanguageSettings {
  return { owner, record, knowledge };
}

const STEP = {
  specId: 'ZZ-1',
  title: 'Print the date',
  folder: '/Users/someone/Development/zz-worktree',
  branch: 'ZZ-1',
  date: '2026-12-05',
  instruction: 'Run your work step.',
};

describe('prompt parts', () => {
  it.each(ACTOR_NAMES)("prompt parts: the %s's prompt holds the base, its brief, its references and the language lines", (actor) => {
    const configuration = defaults();
    const profile = actorProfile(configuration, actor);
    const prompt = actorSystemPrompt(profile, configuration.language);
    const sdkOption: Options['systemPrompt'] = prompt;
    expect(sdkOption).toBe(prompt);
    expect(prompt.type).toBe('custom');
    expect(prompt.snapshot).toBe(false);
    const parts = [
      readFileSync(join(REPOSITORY, BASE_PROMPT), 'utf8').trim(),
      readFileSync(briefPath(REPOSITORY, actor), 'utf8').trim(),
      ...profile.prompt.references.map((name) => readFileSync(referencePath(REPOSITORY, name), 'utf8').trim()),
      ...languageLines(configuration.language),
    ];
    expect(parts.filter((part) => !prompt.prompt.includes(part))).toEqual([]);
    expect(prompt.prompt.indexOf(parts[0] ?? '')).toBeLessThan(prompt.prompt.indexOf(parts[1] ?? ''));
  });

  it('prompt parts: the defaults name a reference that exists for every actor', () => {
    const configuration = defaults();
    const listed = ACTOR_NAMES.flatMap((actor) => actorProfile(configuration, actor).prompt.references.map((name) => ({ actor, name })));
    expect(listed.length).toBeGreaterThan(0);
    expect(listed.filter(({ name }) => !readFileSync(referencePath(REPOSITORY, name), 'utf8'))).toEqual([]);
  });

  it('prompt parts: the owner-language fields of ask_owner appear only when the owner reads another language than the record', () => {
    const apart = languageLines(settings('pl', 'en', 'en')).join('\n');
    expect(apart).toContain('Write the record in English');
    expect(apart).toContain('Write each question in your ## Clarify, and the label and the description of each option, in English only.');
    expect(apart).toContain('give each question in Polish as `ownerText`, the label of each option as `ownerLabel` and its description as `ownerDescription`');
    expect(apart).not.toMatch(/`\*(en|pl):\*`|both languages/);
    const same = languageLines(settings('en', 'en', 'en')).join('\n');
    expect(same).not.toContain('ownerText');
    expect(same).toContain('Write each question to the owner and the label of each option in English');
  });

  it("prompt parts: the actor's free text in the session follows the owner's language, the vault keeps the record's", () => {
    const apart = languageLines(settings('pl', 'en', 'en')).join('\n');
    expect(apart).toContain(
      '- Write the free text of your session in Polish, because the owner reads it in the terminal. What you write through the vault tools keeps the languages above.',
    );
    expect(languageLines(settings('en', 'en', 'en')).join('\n')).toContain('Write the free text of your session in English');
  });

  it('prompt parts: the record and the knowledge pages follow their own settings', () => {
    const lines = languageLines(settings('pl', 'pl', 'en')).join('\n');
    expect(lines).toContain('Write the record in Polish');
    expect(lines).toContain('Write a knowledge page in English');
    expect(lines).not.toContain('ownerText');
    expect(languageLines(settings('en', 'en', 'pl')).join('\n')).toContain('Write a knowledge page in Polish');
  });

  it('prompt parts: the flow markers, commits and code stay English under every setting', () => {
    const lines = languageLines(settings('pl', 'pl', 'pl')).join('\n');
    expect(lines).toContain('Keep the flow markers in English');
    expect(lines).toContain('**Answer:** —');
    expect(lines).toContain('commit titles, branch names, PR text, code and identifiers in English');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(ACTOR_NAMES)("prompt parts: the %s's prompt is the same on another day and from another folder, and names neither", (actor) => {
    const configuration = defaults();
    const profile = actorProfile(configuration, actor);
    const elsewhere = mkdtempSync(join(tmpdir(), 'spec-run-prompts-'));
    try {
      cpSync(join(REPOSITORY, 'prompts'), join(elsewhere, 'prompts'), { recursive: true });
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2031-03-04T05:06:07Z'));
      const first = actorSystemPrompt(profile, configuration.language).prompt;
      vi.setSystemTime(new Date('2032-08-09T10:11:12Z'));
      const second = actorSystemPrompt(profile, configuration.language, elsewhere).prompt;
      expect(second).toBe(first);
      const launchValues = [REPOSITORY, elsewhere, homedir(), process.cwd(), '2031-03-04', '2032-08-09'];
      expect(launchValues.filter((value) => first.includes(value))).toEqual([]);
    } finally {
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it('prompt parts: the step message holds the spec, the folder, the branch and the date', () => {
    const message = stepMessage(STEP);
    expect(message).toContain(`Spec ${STEP.specId}, ${STEP.title}.`);
    expect(message).toContain(`Working folder: ${STEP.folder}`);
    expect(message).toContain(`Branch: ${STEP.branch}`);
    expect(message).toContain(`Today: ${STEP.date}`);
    expect(message.endsWith(STEP.instruction)).toBe(true);
  });

  it('prompt parts: a missing reference is refused with its path', () => {
    const repository = mkdtempSync(join(tmpdir(), 'spec-run-prompts-'));
    try {
      cpSync(join(REPOSITORY, 'prompts'), join(repository, 'prompts'), { recursive: true, dereference: true });
      const configuration = defaults();
      const profile = actorProfile(configuration, 'qa');
      const missing = { ...profile, prompt: { ...profile.prompt, references: ['no-such-reference'] } };
      expect(() => actorSystemPrompt(missing, configuration.language, repository)).toThrow(referencePath(repository, 'no-such-reference'));
    } finally {
      rmSync(repository, { recursive: true, force: true });
    }
  });
});
