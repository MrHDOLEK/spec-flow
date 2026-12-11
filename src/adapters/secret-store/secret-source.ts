import { execFile } from 'node:child_process';
import { closeSync, fstatSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Environment } from '#lib/child-environment';
import { xdgFolders } from '#lib/xdg-folders';

const run = promisify(execFile);

export const SECRET_SOURCES = ['1password', 'file'] as const;
export type SecretSourceKind = (typeof SECRET_SOURCES)[number];

export const OP_REFERENCE = 'op://';
const GROUP_OR_OTHERS = 0o077;
const OP_OUTPUT_BYTES = 1024 * 1024;

export type SecretSource = {
  kind: SecretSourceKind;
  secret(name: string): Promise<string>;
  sshKey(name: string): Promise<string>;
};

export type OpReader = (reference: string, env: Environment) => Promise<string>;

export type SecretSourceOptions = {
  kind: SecretSourceKind;
  env?: Environment;
  home?: string;
  referenceFile?: string;
  configureFile?: string;
  readOp?: OpReader;
};

export class SecretRefused extends Error {}

export function configureFilePath(configurationRoot: string): string {
  return join(configurationRoot, 'spec-run', 'configure.env');
}

export function namedValues(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const equals = line.indexOf('=');
    if (equals <= 0) continue;
    const name = line.slice(0, equals).trim();
    const value = line.slice(equals + 1).trim();
    const quoted = value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0];
    values.set(name, quoted ? value.slice(1, -1) : value);
  }
  return values;
}

function errorCode(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === 'string' ? code : 'unknown';
}

export const opRead: OpReader = async (reference, env) => {
  try {
    const { stdout } = await run('op', ['read', reference], { env: env as NodeJS.ProcessEnv, encoding: 'utf8', maxBuffer: OP_OUTPUT_BYTES });
    return stdout.replace(/\r?\n$/, '');
  } catch (error) {
    const stderr = (error as { stderr?: unknown }).stderr;
    const shown = typeof stderr === 'string' && stderr.trim() !== '' ? stderr.trim().split('\n')[0] : errorCode(error);
    throw new SecretRefused(`op read failed for ${reference}: ${shown}`);
  }
};

function modeText(mode: number): string {
  return (mode & 0o777).toString(8);
}

function readPrivate(path: string, refuseOpen: (mode: string) => string, refuseRead: (code: string) => string): string {
  let descriptor: number;
  try {
    descriptor = openSync(path, 'r');
  } catch (error) {
    throw new SecretRefused(refuseRead(errorCode(error)));
  }
  try {
    const stats = fstatSync(descriptor);
    const { mode } = stats;
    if (!stats.isFile()) throw new SecretRefused(refuseRead('not a file'));
    if ((mode & GROUP_OR_OTHERS) !== 0) throw new SecretRefused(refuseOpen(modeText(mode)));
    return readFileSync(descriptor, 'utf8');
  } catch (error) {
    if (error instanceof SecretRefused) throw error;
    throw new SecretRefused(refuseRead(errorCode(error)));
  } finally {
    closeSync(descriptor);
  }
}

function placed(path: string, home: string): string {
  if (path === '~' || path.startsWith('~/')) return join(home, path.slice(2));
  return path;
}

function referenceText(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    throw new SecretRefused(`${file}: the reference file cannot be read (${errorCode(error)})`);
  }
}

function onePasswordSource(options: SecretSourceOptions): SecretSource {
  const env = options.env ?? process.env;
  const readOp = options.readOp ?? opRead;
  const reads = new Map<string, Promise<string>>();
  const referenceOf = (name: string): string => {
    if (name.startsWith(OP_REFERENCE)) return name;
    const file = options.referenceFile;
    const reference = file === undefined ? undefined : namedValues(referenceText(file)).get(name);
    if (!reference?.startsWith(OP_REFERENCE)) throw new SecretRefused(`${file ?? 'no reference file'} names no ${OP_REFERENCE} reference for ${name}`);
    return reference;
  };
  const secret = async (name: string): Promise<string> => {
    const reference = referenceOf(name);
    let read = reads.get(reference);
    if (!read) {
      read = readOp(reference, env).then((value) => {
        if (value.trim() === '') throw new SecretRefused(`op read gave no value for ${name}`);
        return value;
      });
      read.catch(() => reads.delete(reference));
      reads.set(reference, read);
    }
    return read;
  };
  return { kind: '1password', secret, sshKey: secret };
}

function fileSource(options: SecretSourceOptions): SecretSource {
  const home = options.home ?? options.env?.HOME;
  if (home === undefined) throw new SecretRefused('the file secret source reads configure.env in a home folder, and it was given none');
  const file = options.configureFile ?? configureFilePath(xdgFolders(options.env ?? {}, home).configuration);
  let values: Map<string, string> | undefined;
  const read = (): Map<string, string> => {
    if (values) return values;
    const text = readPrivate(
      file,
      (mode) => `${file}: group or others may open it (mode ${mode}). Run chmod 600 ${file}`,
      (code) => `${file}: cannot be read (${code})`,
    );
    values = namedValues(text);
    return values;
  };
  const secret = async (name: string): Promise<string> => {
    const value = read().get(name);
    if (value === undefined || value === '') throw new SecretRefused(`${file} names no ${name}`);
    return value;
  };
  const sshKey = async (name: string): Promise<string> =>
    readPrivate(
      placed(await secret(name), home),
      (mode) => `${file}: group or others may open the key file that ${name} names (mode ${mode}). Run chmod 600 on it`,
      (code) => `${file}: the key file that ${name} names cannot be read (${code})`,
    );
  return { kind: 'file', secret, sshKey };
}

export function secretSource(options: SecretSourceOptions): SecretSource {
  return options.kind === '1password' ? onePasswordSource(options) : fileSource(options);
}
