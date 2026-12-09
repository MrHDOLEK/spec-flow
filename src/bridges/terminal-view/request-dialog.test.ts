import { describe, expect, it } from 'vitest';
import { questionItems } from './request-dialog.ts';

describe('request dialog', () => {
  it('question: options carry their description, the recommended one first and marked, then other', () => {
    const items = questionItems({
      id: 'D1',
      text: 'Which?',
      options: [
        { key: 'A', label: 'one' },
        { key: 'B', label: 'two', description: 'the cheaper one' },
      ],
      recommended: 'B',
    });
    expect(items).toEqual([
      { value: 'B', label: 'B: two (recommended)', description: 'the cheaper one' },
      { value: 'A', label: 'A: one' },
      { value: 'other', label: 'other: type your words' },
    ]);
  });

  it("question: options show the owner's label and description when the question carries them", () => {
    const items = questionItems({
      id: 'D1',
      text: 'Which?',
      humanText: 'Który?',
      options: [
        { key: 'A', label: 'one', humanLabel: 'jeden' },
        { key: 'B', label: 'two', humanLabel: 'dwa', description: 'the cheaper one', humanDescription: 'tańszy' },
      ],
      recommended: 'B',
    });
    expect(items).toEqual([
      { value: 'B', label: 'B: dwa (recommended)', description: 'tańszy' },
      { value: 'A', label: 'A: jeden' },
      { value: 'other', label: 'other: type your words' },
    ]);
  });
});
