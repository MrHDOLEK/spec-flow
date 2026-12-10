import { describe, expect, it } from 'vitest';
import { type KeyPlace, terminalKeys } from './terminal-keys.ts';

const ESC = '\u001b';
const SHIFT_TAB = '\u001b[Z';
const CTRL_C = '\u0003';

type Dialog = { takesEscape: boolean; idle: boolean };

function recordingPlace(working: readonly string[], dialog: Dialog = { takesEscape: false, idle: true }): KeyPlace & { done: string[] } {
  const done: string[] = [];
  return {
    done,
    hangUp: () => done.push('hang up'),
    menuOpen: () => false,
    switchMode: () => done.push('switch mode'),
    escapeDialog: () => {
      if (dialog.takesEscape) done.push('dialog escape');
      return dialog.takesEscape;
    },
    dialogIdle: () => dialog.idle,
    working: () => working,
    interrupt: (asked) => done.push(`interrupt ${asked.join(', ')}`),
  };
}

describe('terminal view keys', () => {
  it('Shift+Tab switches the permission mode and takes the key', () => {
    const place = recordingPlace(['first']);

    const taken = terminalKeys(place)(SHIFT_TAB);

    expect([taken, place.done]).toEqual([{ consume: true }, ['switch mode']]);
  });

  it('Esc interrupts every working asker when the dialog is idle', () => {
    const place = recordingPlace(['first', 'second']);

    const taken = terminalKeys(place)(ESC);

    expect([taken, place.done]).toEqual([{ consume: true }, ['interrupt first, second']]);
  });

  it('Esc goes to an open dialog first and interrupts nobody', () => {
    const place = recordingPlace(['first'], { takesEscape: true, idle: false });

    const taken = terminalKeys(place)(ESC);

    expect([taken, place.done]).toEqual([{ consume: true }, ['dialog escape']]);
  });

  it('Esc passes on while a request shows or nobody works', () => {
    const asking = recordingPlace(['first'], { takesEscape: false, idle: false });
    const resting = recordingPlace([]);

    const taken = [terminalKeys(asking)(ESC), terminalKeys(resting)(ESC)];

    expect([taken, asking.done, resting.done]).toEqual([[undefined, undefined], [], []]);
  });

  it('Ctrl+C hangs up and takes the key', () => {
    const place = recordingPlace(['first']);

    const taken = terminalKeys(place)(CTRL_C);

    expect([taken, place.done]).toEqual([{ consume: true }, ['hang up']]);
  });
});
