import { basename } from 'node:path';
import { commandWords } from './read-only-commands.ts';
import { NIX_SHELL_RUN } from '../values/index.ts';
import type { Segment, Word } from '../../../lib/shell-words/index.ts';

export type InnerScript = { text: string } | { unknown: true };

const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const SHELL_OPTION_WITH_VALUE = /^[-+][A-Za-z]*[oO]$/;
const SHELL_LONG_OPTION_WITH_VALUE = new Set(['--rcfile', '--init-file']);
const SHORT_OPTIONS = /^[-+][A-Za-z]+$/;
const NIX_SHELL_SCRIPT_OPTIONS = new Set([NIX_SHELL_RUN, '--command']);

function known(word: Word | undefined): InnerScript {
  if (word === undefined || word.substitutions.length > 0 || word.expands) return { unknown: true };
  return { text: word.text };
}

function shellScript(words: Word[]): InnerScript | undefined {
  let readsString = false;
  let at = 1;
  for (; at < words.length; at += 1) {
    const text = words[at]?.text ?? '';
    if (text === '--' || text === '-') {
      at += 1;
      break;
    }
    if (SHELL_LONG_OPTION_WITH_VALUE.has(text)) {
      at += 1;
      continue;
    }
    if (text.startsWith('--')) continue;
    if (!SHORT_OPTIONS.test(text)) break;
    if (text.startsWith('-') && text.includes('c')) readsString = true;
    if (SHELL_OPTION_WITH_VALUE.test(text)) at += 1;
  }
  return readsString ? known(words[at]) : undefined;
}

function evalScript(words: Word[]): InnerScript {
  const rest = words.slice(1);
  if (rest.some((word) => word.substitutions.length > 0 || word.expands)) return { unknown: true };
  return { text: rest.map((word) => word.text).join(' ') };
}

function nixShellScript(words: Word[]): InnerScript | undefined {
  const at = words.findIndex((word) => NIX_SHELL_SCRIPT_OPTIONS.has(word.text));
  return at < 0 ? undefined : known(words[at + 1]);
}

export function innerScript(segment: Segment): InnerScript | undefined {
  const command = commandWords(segment);
  if (!command || command.words.length === 0) return undefined;
  const words = segment.words.slice(segment.words.length - command.words.length);
  const name = basename(command.words[0] ?? '');
  if (SHELLS.has(name)) return shellScript(words);
  if (name === 'eval') return evalScript(words);
  if (name === 'nix-shell') return nixShellScript(words);
  return undefined;
}
