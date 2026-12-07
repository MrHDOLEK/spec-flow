import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { briefPath, PROMPTS_FOLDER, REFERENCES_FOLDER, referencePath } from '../actor-operations/brief-files.ts';
import { ACTOR_NAMES, type ActorName } from '../run-configuration/configuration-schema.ts';
import type { ActorProfile } from '../flow-contracts/actor-profile.ts';
import type { LanguageSettings } from '../flow-contracts/owner-language.ts';
import { LANGUAGES_HEADING, languageLines } from './language-lines.ts';
import { INSTALL_ROOT } from '../lib/install-root/index.ts';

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

export function actorSystemPrompt(profile: ActorProfile, language: LanguageSettings, repository: string = TOOL_REPOSITORY): ActorSystemPrompt {
  const parts = [
    partText(join(repository, BASE_PROMPT)),
    [`# Your brief: ${profile.prompt.brief}`, '', partText(briefPath(repository, briefName(profile.prompt.brief)))].join('\n'),
    ...profile.prompt.references.map((name) => referencePart(repository, name)),
    [LANGUAGES_HEADING, '', ...languageLines(language)].join('\n'),
  ];
  return { type: 'custom', prompt: parts.join('\n\n'), snapshot: false };
}
