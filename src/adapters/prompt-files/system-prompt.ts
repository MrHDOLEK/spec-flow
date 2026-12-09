import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { briefPath, PROMPTS_FOLDER, REFERENCES_FOLDER, referencePath } from './brief-files.ts';
import type { AgentProfile } from '../../core/process-engine/values/index.ts';
import type { LanguageSettings } from '../../processes/spec-flow/values/index.ts';
import { ACTOR_NAMES, type ActorName, LANGUAGES_HEADING, languageLines } from '../../processes/spec-flow/values/index.ts';
import { INSTALL_ROOT } from '../../lib/install-root/index.ts';

export const BASE_PROMPT = `${PROMPTS_FOLDER}/base.md`;
export const TOOL_REPOSITORY = INSTALL_ROOT;

export type ActorSystemPrompt = { type: 'custom'; prompt: string; snapshot: false };

export class PromptPartMissing extends Error {}

function partText(path: string): string {
  if (!existsSync(path)) throw new PromptPartMissing(`prompt part missing: ${path}`);
  return readFileSync(path, 'utf8').trim();
}

function briefName(name: string): ActorName {
  const known: readonly string[] = ACTOR_NAMES;
  if (!known.includes(name)) throw new PromptPartMissing(`no brief named ${name}; the briefs: ${ACTOR_NAMES.join(', ')}`);
  return name as ActorName;
}

function referencePart(repository: string, name: string): string {
  return [`# Reference: ${REFERENCES_FOLDER}/${name}.md`, '', partText(referencePath(repository, name))].join('\n');
}

export function actorSystemPrompt(profile: AgentProfile, language: LanguageSettings, repository: string = TOOL_REPOSITORY): ActorSystemPrompt {
  const parts = [
    partText(join(repository, BASE_PROMPT)),
    [`# Your brief: ${profile.prompt.brief}`, '', partText(briefPath(repository, briefName(profile.prompt.brief)))].join('\n'),
    ...profile.prompt.references.map((name) => referencePart(repository, name)),
    [LANGUAGES_HEADING, '', ...languageLines(language)].join('\n'),
  ];
  return { type: 'custom', prompt: parts.join('\n\n'), snapshot: false };
}
