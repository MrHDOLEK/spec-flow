import type { AutocompleteItem, AutocompleteProvider, AutocompleteSuggestions } from '@earendil-works/pi-tui';

export type MenuCommand = { readonly name: string; readonly usage: string; readonly description: string };

type EditedLines = { lines: string[]; cursorLine: number; cursorCol: number };

const MENU_MARK = '/';
const FIRST_LINE = 0;
const COMMAND_NAME = /^\/\S*$/;

export class CommandMenu implements AutocompleteProvider {
  readonly triggerCharacters: string[] = [];
  readonly #commands: readonly MenuCommand[];

  constructor(commands: readonly MenuCommand[]) {
    this.#commands = commands;
  }

  async getSuggestions(lines: string[], cursorLine: number, cursorCol: number, options: { force?: boolean }): Promise<AutocompleteSuggestions | null> {
    if (options.force || cursorLine !== FIRST_LINE) return null;
    const typed = (lines[FIRST_LINE] ?? '').slice(0, cursorCol);
    if (!COMMAND_NAME.test(typed)) return null;
    const items = this.#commands
      .filter((command) => command.name.startsWith(typed.slice(MENU_MARK.length)))
      .map((command): AutocompleteItem => ({ value: command.name, label: command.usage, description: command.description }));
    return items.length === 0 ? null : { items, prefix: typed };
  }

  applyCompletion(lines: string[], cursorLine: number, cursorCol: number, item: AutocompleteItem, prefix: string): EditedLines {
    const line = lines[cursorLine] ?? '';
    const head = line.slice(0, cursorCol - prefix.length);
    const completed = `${head}${MENU_MARK}${item.value} `;
    const edited = [...lines];
    edited[cursorLine] = `${completed}${line.slice(cursorCol)}`;
    return { lines: edited, cursorLine, cursorCol: completed.length };
  }

  shouldTriggerFileCompletion(): boolean {
    return false;
  }
}
