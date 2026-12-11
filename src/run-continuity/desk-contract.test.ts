import { describe, expect, it } from 'vitest';
import type { MenuCommand } from '#bridges/terminal-view';
import { DESK_KEY, DESK_OPERATION_NAMES, deskSystemPrompt, ownerCommandTable } from '#processes/spec-flow/api';

const MENU_DESCRIPTION_LIMIT = 60;

describe('desk contract', () => {
  it('the command table fits the menu of the view, each description under 60 characters', () => {
    const commands: readonly MenuCommand[] = ownerCommandTable;

    const long = commands.filter((command) => command.description.length >= MENU_DESCRIPTION_LIMIT);

    expect(long).toEqual([]);
  });

  it('the desk prompt names the desk and each operation of the desk', () => {
    const prompt = deskSystemPrompt({ owner: 'pl', record: 'en', knowledge: 'en' });

    const missing = [DESK_KEY, ...DESK_OPERATION_NAMES].filter((name) => !prompt.includes(name));

    expect(missing).toEqual([]);
  });

  it('the desk prompt says the desk renames nothing and the owner types /rename <words>', () => {
    const prompt = deskSystemPrompt({ owner: 'pl', record: 'en', knowledge: 'en' });

    const renameLines = prompt.split('\n').filter((line) => line.includes('/rename <words>'));

    expect(renameLines).toEqual(['You cannot rename the run. When the owner asks for a run name, reply that the owner types /rename <words>, and forward nothing.']);
  });
});
