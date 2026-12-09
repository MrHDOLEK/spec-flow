import { describe, expect, it } from 'vitest';
import { research } from '#processes/research/dsl';
import { specFlow } from '#processes/spec-flow/dsl';
import { configurationSchema } from './configuration-schema.ts';

describe('definition settings', () => {
  it.each([
    ['spec flow', specFlow.settings],
    ['research', research.settings],
  ])('the configuration schema holds every settings part of the %s definition', (_name, settings) => {
    const parts = Object.keys(settings);

    const missing = parts.filter((part) => !(part in configurationSchema.shape));

    expect(missing).toEqual([]);
  });
});
