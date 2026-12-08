import { describe, expect, it } from 'vitest';
import { isModeSwitchLine, modeSwitchLine } from './permission-mode-texts.ts';

describe('permission mode texts', () => {
  it('a mode switch line of any one-word mode is one, and a reply around it or with a spaced name is not', () => {
    const replies = [
      modeSwitchLine('ask'),
      modeSwitchLine('read-only'),
      'mode: read only, from the next actor launch',
      'mode: , from the next actor launch',
      `${modeSwitchLine('auto')} now`,
      'the mode stays auto',
    ];

    const switches = replies.map(isModeSwitchLine);

    expect(switches).toEqual([true, true, false, false, false, false]);
  });
});
