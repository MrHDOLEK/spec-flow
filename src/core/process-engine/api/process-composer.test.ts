import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { PermissionMode, ToolCallRule } from '../rules/index.ts';
import type { CallFacts } from '../values/index.ts';
import { ProcessComposer } from './process-composer.ts';

const passing: ToolCallRule<CallFacts> = { name: 'passing', judge: () => ({ kind: 'pass' }), describe: () => ({ title: 'passing', lines: [], parts: [] }) };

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

    expect(Object.keys(definition.settings)).toEqual(['auto', 'context', 'language', 'environment', 'rules', 'probe', 'permissions']);
  });

  it('a settings part listed twice is refused', () => {
    const composer = ProcessComposer.named<unknown, unknown>('probe');

    const listedTwice = () => composer.settings({ rules: z.boolean() });

    expect(listedTwice).toThrow('settings part rules is listed twice');
  });
});
