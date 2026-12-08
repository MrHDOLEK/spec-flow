import { describe, expect, it } from 'vitest';
import { specFlow } from '../../processes/spec-flow/dsl/index.ts';
import { configurationSchema } from './configuration-schema.ts';

describe('definition settings', () => {
  it('the configuration schema holds every settings part of the spec flow definition', () => {
    const parts = Object.keys(specFlow.settings);

    const missing = parts.filter((part) => !(part in configurationSchema.shape));

    expect(missing).toEqual([]);
  });
});
