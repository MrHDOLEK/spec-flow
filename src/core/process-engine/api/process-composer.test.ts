import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { PermissionMode, ToolCallRule } from '../rules/index.ts';
import type { CallFacts, SubjectForm } from '../values/index.ts';
import type { AgentOperation } from './agent-operations.ts';
import { ProcessComposer } from './process-composer.ts';

const passing: ToolCallRule<CallFacts> = { name: 'passing', judge: () => ({ kind: 'pass' }), describe: () => ({ title: 'passing', lines: [], parts: [] }) };

class TwoLetters implements SubjectForm {
  readonly #length = 2;

  holds(text: unknown): text is string {
    return typeof text === 'string' && text.length === this.#length;
  }

  refusal(text: unknown): string {
    return `not ${this.#length} letters: ${String(text)}`;
  }
}

const twoLetters: SubjectForm = new TwoLetters();

function tool(name: string): AgentOperation {
  return { name, description: name, inputSchema: {}, call: async () => name };
}

const asking: PermissionMode = {
  name: 'asking',
  rank: 0,
  launch: 'ask-each',
  userLayerOnly: false,
  narrow: (_call, verdict) => verdict,
  refusal: () => undefined,
  describe: () => ({ title: 'asking', lines: [], parts: [] }),
};

describe('process composer', () => {
  it('compose freezes the definition and each of its lists, so no reader changes a part', () => {
    const composer = ProcessComposer.named<unknown, unknown>('probe').rules(passing).permissions(asking).floor(() => false, []);

    const definition = composer.compose();

    expect([definition, definition.rules, definition.permissions, definition.answers, definition.floorCases].map(Object.isFrozen)).toEqual([true, true, true, true, true]);
  });

  it('the settings list holds the engine parts, the added parts and the permission part of the modes', () => {
    const composer = ProcessComposer.named<unknown, unknown>('probe').settings({ probe: z.boolean() }).permissions(asking);

    const definition = composer.compose();

    expect(Object.keys(definition.settings)).toEqual(['auto', 'context', 'language', 'environment', 'sandbox', 'rules', 'probe', 'permissions']);
  });

  it('a settings part listed twice is refused', () => {
    const composer = ProcessComposer.named<unknown, unknown>('probe');

    const listedTwice = () => composer.settings({ rules: z.boolean() });

    expect(listedTwice).toThrow('settings part rules is listed twice');
  });

  it('the definition keeps the checks of the subject form it was given, frozen, also when a class holds them', () => {
    const composer = ProcessComposer.named<unknown, unknown>('probe').subjectForm(twoLetters);

    const definition = composer.compose();

    expect([definition.subjectForm.holds('ab'), definition.subjectForm.holds('abc'), definition.subjectForm.refusal('abc'), Object.isFrozen(definition.subjectForm)]).toEqual([true, false, 'not 2 letters: abc', true]);
  });

  it('the definition lists the agent tools of the process in order, frozen', () => {
    const composer = ProcessComposer.named<unknown, unknown>('probe').operations(tool('first')).operations(tool('second'));

    const definition = composer.compose();

    expect([definition.operations.map((operation) => operation.name), Object.isFrozen(definition.operations)]).toEqual([['first', 'second'], true]);
  });

  it('an agent tool listed twice is refused', () => {
    const composer = ProcessComposer.named<unknown, unknown>('probe').operations(tool('first'));

    const listedTwice = () => composer.operations(tool('first'));

    expect(listedTwice).toThrow('agent tool first is listed twice');
  });
});
