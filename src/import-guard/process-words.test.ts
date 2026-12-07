import { describe, expect, it } from 'vitest';
import { INSTALL_ROOT } from '../lib/install-root/index.ts';
import { NAME_RULES } from './boundary-map.ts';
import { refusedNames, type SourceFile, sourceFiles } from './code-checks.ts';
import { placeExclusions } from './place-exclusions.ts';

const E = 'src/core/process-engine';

const MUST_FAIL: readonly SourceFile[] = [
  { path: `${E}/values/subject.ts`, text: 'export type SpecId = string;' },
  { path: 'src/lib/scope-registry/scope-registry.ts', text: 'export type RunKey = string;' },
  { path: `${E}/api/composer.ts`, text: 'export class ExecutionBuilder {}' },
  { path: `${E}/values/step-end.ts`, text: 'export type StepEnd = { slice: string };' },
  { path: 'src/lib/deadline-waits/deadline-waits.ts', text: 'export interface DeadlineWaits { answer(reply: string): void }' },
  { path: `${E}/io/session.ts`, text: 'export type ClaudeSession = { id: string };' },
  { path: 'src/bridges/terminal-view/view.ts', text: 'export class OwnerView {}' },
  { path: 'src/lib/run-key/index.ts', text: 'export const key = 1;' },
  { path: 'src/lib/clock/spec-clock.ts', text: 'export const now = 1;' },
  { path: 'src/lib/pipeline/pipeline.ts', text: 'export class Pipeline { get runs(): number { return 0; } }' },
];

const MUST_PASS: readonly SourceFile[] = [
  { path: 'src/lib/pipeline/pipeline.ts', text: 'export class Pipeline { run(): void {} }' },
  { path: 'src/lib/resource-scope/resource-scope.ts', text: 'export class ResourceScope { close(): void {} }' },
  { path: `${E}/values/step-end.ts`, text: 'export type StepEnd = { reroute: { line: string } };' },
  { path: 'src/lib/deadline-waits/deadline-waits.ts', text: 'export interface DeadlineWaits { settle(reply: string): void }' },
  { path: `${E}/api/composer.ts`, text: 'export class ProcessComposer {}' },
  { path: `${E}/io/knowledge.ts`, text: 'export interface KnowledgeGraph { read(): string }' },
];

describe('process words', () => {
  it.each(MUST_FAIL.map((file) => [`${file.path}: ${file.text}`, file] as const))('refuses %s', (_name, file) => {
    const hits = refusedNames([file], []);

    expect(hits).not.toEqual([]);
  });

  it.each(MUST_PASS.map((file) => [`${file.path}: ${file.text}`, file] as const))('passes %s', (_name, file) => {
    const hits = refusedNames([file], []);

    expect(hits).toEqual([]);
  });

  it('the places of check 11 hold no word of a refused list', () => {
    const files = sourceFiles(
      INSTALL_ROOT,
      NAME_RULES.flatMap((rule) => rule.places),
    );

    const hits = refusedNames(files, placeExclusions());

    expect(hits).toEqual([]);
  });
});
