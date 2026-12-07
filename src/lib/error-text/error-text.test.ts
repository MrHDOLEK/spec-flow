import { describe, expect, it } from 'vitest';
import { errorText } from './index.ts';

describe('error-text isolation', () => {
  it('an error gives its message, without its name or stack', () => {
    const error = new TypeError('the folder is gone');

    const text = errorText(error);

    expect(text).toBe('the folder is gone');
  });

  it('a thrown value that is not an error gives its string form', () => {
    const thrown = [42, 'plain words', undefined];

    const texts = thrown.map(errorText);

    expect(texts).toEqual(['42', 'plain words', 'undefined']);
  });
});
