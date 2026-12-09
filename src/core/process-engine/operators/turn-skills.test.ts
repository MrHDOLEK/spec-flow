import { describe, expect, it } from 'vitest';
import { turnSkills } from './index.ts';

const NAMED = ['pdf', 'docx'];

describe('turn skills', () => {
  it.each([
    [true, { inRequest: NAMED, asContext: [] }],
    [false, { inRequest: [], asContext: NAMED }],
  ])('skills decision: a runner whose loadsSkills is %s gets the named skills in the request or through the context', (loadsSkills, skills) => {
    const decided = turnSkills({ loadsSkills }, NAMED);

    expect(decided).toEqual(skills);
  });
});
