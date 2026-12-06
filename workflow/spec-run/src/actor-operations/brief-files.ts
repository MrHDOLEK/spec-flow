import { join } from 'node:path';
import { FLOW_SERVER_NAME } from '../flow-contracts/actor-server.ts';
import type { ActorName } from '../run-configuration/configuration-schema.ts';

export const PROMPTS_FOLDER = 'workflow/spec-run/prompts';
export const BRIEFS_FOLDER = `${PROMPTS_FOLDER}/briefs`;
export const REFERENCES_FOLDER = `${PROMPTS_FOLDER}/references`;

export function briefPath(repo: string, name: ActorName): string {
  return join(repo, BRIEFS_FOLDER, `${name}.md`);
}

export function referencePath(repo: string, name: string): string {
  return join(repo, REFERENCES_FOLDER, `${name}.md`);
}

const TOOL_PREFIX = new RegExp(`^mcp__${FLOW_SERVER_NAME}__`);
const SNAKE_NAME = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+/;

export function namedTools(brief: string): string[] {
  const spans = [...brief.matchAll(/`([^`\n]+)`/g)].map((match) => (match[1] ?? '').replace(TOOL_PREFIX, ''));
  const names = spans.map((span) => SNAKE_NAME.exec(span)?.[0]).filter((name) => name !== undefined);
  return [...new Set(names)].sort();
}
