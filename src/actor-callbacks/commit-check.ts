import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { gitWords } from '../adapters/version-history/index.ts';
import { commandWords, leadingAssignments } from './read-only-commands.ts';
import type { Segment, Word } from '../lib/shell-words/index.ts';

export type CommitSettings = { check: string; body: boolean; trailers: boolean; noVerify: boolean };

export type CommitRules = CommitSettings & { script: string | undefined };

export type CommitOutcome = { kind: 'refuse'; reason: string } | { kind: 'ask' } | undefined;

type CommitArgs = { messages: (string | undefined)[]; files: string[]; noVerify: boolean; unread: boolean };

type GitCall = { sub: string; globals: string[]; rest: Word[] };

const TRAILER = /^[A-Za-z][A-Za-z0-9-]*: \S/;
const SUBSTITUTED = '$(…)';
const SHORT_FLAGS_WITH_VALUE = new Set(['m', 'F', 'C', 'c', 't']);
const SHORT_FLAGS_UNREAD = new Set(['C', 'c', 't', 'e']);
const NO_VERIFY = '--no-verify';
const NO_VERIFY_SHORTEST = '--no-v';
const LONG_WITH_VALUE = ['--message', '--file', '--reuse-message', '--reedit-message', '--template', '--fixup', '--squash', '--author', '--date', '--cleanup', '--trailer', '--pathspec-from-file'];
const LONG_FLAGS = [
  ...LONG_WITH_VALUE,
  '--amend',
  '--no-edit',
  '--edit',
  '--verify',
  '--verbose',
  '--all',
  '--patch',
  '--signoff',
  '--allow-empty',
  '--allow-empty-message',
  '--only',
  '--include',
  '--dry-run',
  '--quiet',
  '--reset-author',
  '--untracked-files',
  '--gpg-sign',
  '--no-gpg-sign',
  '--status',
  '--no-status',
  '--short',
  '--branch',
  '--porcelain',
  '--long',
  '--null',
  '--interactive',
  '--no-post-rewrite',
  '--pathspec-file-nul',
];
const LONG_UNREAD = new Set(['--reuse-message', '--reedit-message', '--template', '--fixup', '--squash', '--edit', '--trailer', '--interactive', '--patch']);
const HOOKS_PATH = /^core\.hookspath(=|$)/i;
const CONFIG_ENVIRONMENT = /^GIT_CONFIG/;
const HOOKED_SUBCOMMANDS = new Set(['commit', 'push']);

export function startCommitRules(settings: CommitSettings): CommitRules {
  return { ...settings, script: existsSync(settings.check) ? readFileSync(settings.check, 'utf8') : undefined };
}

function heredocMessage(word: Word): string | undefined {
  if (word.text !== SUBSTITUTED || word.substitutions.length !== 1) return undefined;
  const [segment, ...rest] = word.substitutions[0]?.segments ?? [];
  if (!segment || rest.length > 0) return undefined;
  const [name, ...args] = segment.words.map((part) => part.text);
  const [heredoc, ...more] = segment.heredocs;
  if (name !== 'cat' || args.length > 0 || heredoc === undefined || more.length > 0 || heredoc.expands) return undefined;
  return heredoc.text;
}

function messageOf(word: Word | undefined): string | undefined {
  if (!word || word.expands) return undefined;
  if (word.substitutions.length === 0) return word.text;
  return heredocMessage(word);
}

function gitCall(segment: Segment): GitCall | undefined {
  const command = commandWords(segment);
  if (!command || basename(command.words[0] ?? '') !== 'git') return undefined;
  const start = segment.words.length - command.words.length + 1;
  const { globals, at } = gitWords(segment.words.slice(start).map((word) => word.text));
  const sub = segment.words[start + at]?.text;
  return sub === undefined ? undefined : { sub, globals, rest: segment.words.slice(start + at + 1) };
}

function longOption(text: string): string | undefined {
  const name = text.split('=')[0] ?? text;
  if (name.length >= NO_VERIFY_SHORTEST.length && NO_VERIFY.startsWith(name)) return NO_VERIFY;
  if (LONG_FLAGS.includes(name)) return name;
  const matches = LONG_FLAGS.filter((option) => option.startsWith(name));
  return matches.length === 1 ? matches[0] : undefined;
}

function shortFlags(flag: string, next: Word | undefined, parsed: CommitArgs): number {
  const letters = flag.slice(1);
  for (let at = 0; at < letters.length; at += 1) {
    const letter = letters[at] ?? '';
    if (letter === 'n') parsed.noVerify = true;
    if (SHORT_FLAGS_UNREAD.has(letter)) parsed.unread = true;
    if (letter === 'S') return 1;
    if (!SHORT_FLAGS_WITH_VALUE.has(letter)) continue;
    const attached = letters.slice(at + 1);
    if (letter === 'm') parsed.messages.push(attached !== '' ? attached : messageOf(next));
    if (letter === 'F') parsed.files.push(attached !== '' ? attached : (next?.text ?? '-'));
    return attached !== '' ? 1 : 2;
  }
  return 1;
}

function longFlag(word: Word, next: Word | undefined, parsed: CommitArgs): number {
  const option = longOption(word.text);
  if (option === undefined) {
    parsed.unread = true;
    return 1;
  }
  const at = word.text.indexOf('=');
  const attached = at < 0 ? undefined : word.text.slice(at + 1);
  if (option === NO_VERIFY) parsed.noVerify = true;
  if (LONG_UNREAD.has(option)) parsed.unread = true;
  if (option === '--message') parsed.messages.push(attached === undefined ? messageOf(next) : word.substitutions.length > 0 || word.expands ? undefined : attached);
  if (option === '--file') parsed.files.push(attached ?? next?.text ?? '-');
  return LONG_WITH_VALUE.includes(option) && attached === undefined ? 2 : 1;
}

function commitArgs(words: Word[]): CommitArgs {
  const parsed: CommitArgs = { messages: [], files: [], noVerify: false, unread: false };
  let index = 0;
  while (index < words.length) {
    const word = words[index];
    const text = word?.text ?? '';
    if (!word || text === '--') break;
    if (text.startsWith('--')) index += longFlag(word, words[index + 1], parsed);
    else if (/^-[A-Za-z]/.test(text)) index += shortFlags(text, words[index + 1], parsed);
    else index += 1;
  }
  return parsed;
}

function checkedText(message: string, rules: CommitRules): { text: string; refusal?: string } {
  const lines = message.replace(/\n+$/, '').split('\n');
  const paragraphs = message.trim().split(/\n\s*\n/);
  const last = paragraphs.length > 1 ? (paragraphs.at(-1) ?? '') : '';
  const trailers = last.split('\n').every((line) => TRAILER.test(line)) && last !== '';
  if (!rules.trailers && rules.body && trailers) return { text: message, refusal: 'commit trailers are off in commits.trailers' };
  const kept = rules.trailers && trailers ? paragraphs.slice(0, -1).join('\n\n') : message;
  return { text: rules.body ? (lines[0] ?? '') : kept };
}

function runCheck(rules: CommitRules, text: string, cwd: string): string | undefined {
  if (rules.script === undefined) return `the commit check ${rules.check} is missing`;
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-commit-'));
  const file = join(folder, 'COMMIT_EDITMSG');
  const check = join(folder, 'commit-msg');
  writeFileSync(file, `${text}\n`);
  writeFileSync(check, rules.script);
  try {
    execFileSync('/bin/sh', [check, file], { cwd, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
    return undefined;
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr ?? '';
    const said = stderr.split('\n').map((line) => line.trim()).filter((line) => line !== '').slice(0, 2).join(' ');
    return `the commit check refused the message${said ? `: ${said}` : ''}`;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function hooksPathRefusal(segment: Segment, call: GitCall): string | undefined {
  if (!HOOKED_SUBCOMMANDS.has(call.sub)) return undefined;
  const set = call.globals.some((global) => {
    const [flag, ...value] = global.split('=');
    return (flag === '-c' || flag?.startsWith('--config-env')) && HOOKS_PATH.test(flag === '-c' ? value.join('=') : global.slice(global.indexOf('=') + 1));
  });
  if (set) return `core.hooksPath set on the command line skips the ${call.sub} hooks`;
  const command = commandWords(segment);
  const configured = command !== undefined && leadingAssignments(segment, command).some((text) => CONFIG_ENVIRONMENT.test(text));
  return configured ? `git configuration from the environment on ${call.sub} can skip its hooks` : undefined;
}

function fileMessage(file: string, cwd: string): string | undefined {
  if (file === '-') return undefined;
  const path = resolve(cwd, file);
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
}

export function commitDecision(segments: Segment[], rules: CommitRules, cwd: string): CommitOutcome {
  let ask = false;
  for (const segment of segments) {
    const call = gitCall(segment);
    if (!call) continue;
    const hooks = hooksPathRefusal(segment, call);
    if (hooks) return { kind: 'refuse', reason: hooks };
    if (call.sub !== 'commit') continue;
    const parsed = commitArgs(call.rest);
    if (parsed.noVerify && !rules.noVerify) return { kind: 'refuse', reason: 'a commit with --no-verify, which commits.noVerify turns off' };
    const parts = [...parsed.messages, ...parsed.files.map((file) => fileMessage(file, cwd))];
    if (parsed.unread || parts.length === 0 || parts.some((part) => part === undefined)) {
      ask = true;
      continue;
    }
    const checked = checkedText(parts.join('\n\n'), rules);
    if (checked.refusal) return { kind: 'refuse', reason: checked.refusal };
    const refusal = runCheck(rules, checked.text, cwd);
    if (refusal) return { kind: 'refuse', reason: refusal };
  }
  return ask ? { kind: 'ask' } : undefined;
}
