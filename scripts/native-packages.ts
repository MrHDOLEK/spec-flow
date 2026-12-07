import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { installPath } from '../src/lib/install-root/index.ts';

type LockEntry = { version?: string; optional?: boolean; os?: string[]; cpu?: string[] };

export type Platform = { os: string; cpu: string; libc: 'glibc' | 'musl' | undefined };

const LOCK_FILE = installPath('package-lock.json');
const TOP_LEVEL = /^node_modules\/((?:@[^/]+\/)?[^/]+)$/;
const BUNDLED_CLAUDE_CODE = '@anthropic-ai/claude-agent-sdk-';
const MUSL = /musl/;

function allows(listed: string[] | undefined, value: string): boolean {
  if (!listed || listed.length === 0) return true;
  if (listed.includes(value)) return true;
  if (listed.includes(`!${value}`)) return false;
  return listed.every((item) => item.startsWith('!'));
}

function fitsLibc(name: string, platform: Platform): boolean {
  if (platform.os !== 'linux' || platform.libc === undefined) return true;
  return MUSL.test(name) === (platform.libc === 'musl');
}

export function nativePackages(lock: { packages: Record<string, LockEntry> }, platform: Platform): string[] {
  return Object.entries(lock.packages).flatMap(([path, entry]) => {
    const name = TOP_LEVEL.exec(path)?.[1];
    if (!name || !entry.optional || !entry.version || !entry.os || !entry.cpu) return [];
    if (name.startsWith(BUNDLED_CLAUDE_CODE)) return [];
    if (!allows(entry.os, platform.os) || !allows(entry.cpu, platform.cpu) || !fitsLibc(name, platform)) return [];
    return [`${name}@${entry.version}`];
  });
}

function runningLibc(): Platform['libc'] {
  if (process.platform !== 'linux') return undefined;
  const header = (process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined)?.header;
  return header?.glibcVersionRuntime ? 'glibc' : 'musl';
}

type OptionValue = string | boolean | undefined;

function textOption(name: string, value: OptionValue): string | undefined {
  if (typeof value === 'boolean' || value === '') throw new Error(`native-packages: --${name} takes a value, not ${JSON.stringify(value)}`);
  return value;
}

function libcOf(value: OptionValue): Platform['libc'] {
  if (value === undefined) return runningLibc();
  if (value === 'glibc' || value === 'musl') return value;
  throw new Error(`native-packages: --libc takes glibc or musl, not ${value}`);
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const { values } = parseArgs({ strict: false, options: { os: { type: 'string' }, cpu: { type: 'string' }, libc: { type: 'string' } } });
  const platform: Platform = {
    os: textOption('os', values.os) ?? process.platform,
    cpu: textOption('cpu', values.cpu) ?? process.arch,
    libc: libcOf(values.libc),
  };
  for (const line of nativePackages(JSON.parse(readFileSync(LOCK_FILE, 'utf8')), platform)) process.stdout.write(`${line}\n`);
}
