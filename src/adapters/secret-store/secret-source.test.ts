import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configureFilePath, secretSource } from './secret-source.ts';
import { VAULT_KEY_NAME } from '#processes/spec-flow/values';
import { vaultKeyReader } from './vault-key.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { xdgFolders } from '#lib/xdg-folders';

const VAULT_DUMMY = 'dummy-vault-key-7f3a';
const SSH_DUMMY = '-----BEGIN OPENSSH PRIVATE KEY-----\ndummy-ssh-key-91c2\n-----END OPENSSH PRIVATE KEY-----';
const FILE_DUMMY = 'dummy-file-secret-55d0';
const LEAKED_DUMMY = 'dummy-leaked-stdout-3e7b';
const PATH_DUMMY = 'dummy-path-value-6a2c';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type OpStandIn = { root: string; home: string; env: NodeJS.ProcessEnv; calls(): string[]; environments(): string };

function opStandIn(): OpStandIn {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-secrets-')));
  folders.push(root);
  const bin = join(root, 'bin');
  const home = join(root, 'home');
  mkdirSync(bin);
  mkdirSync(home);
  const calls = join(root, 'op.calls');
  const environments = join(root, 'op.env');
  writeFileSync(
    join(bin, 'op'),
    [
      '#!/bin/bash',
      `echo "$*" >> '${calls}'`,
      `env >> '${environments}'`,
      'case "$2" in',
      `  op://Homelab/vault/key) printf '%s\\n' '${VAULT_DUMMY}' ;;`,
      `  op://Private/actor/private-key) printf '%b\\n' '${SSH_DUMMY.replaceAll('\n', '\\n')}' ;;`,
      `  op://Homelab/leaky/key) printf '%s\\n' '${LEAKED_DUMMY}'; echo "[ERROR] item is archived" >&2; exit 1 ;;`,
      '  *) echo "[ERROR] no item" >&2; exit 1 ;;',
      'esac',
      '',
    ].join('\n'),
  );
  chmodSync(join(bin, 'op'), 0o755);
  writeFileSync(join(root, 'references.env'), `${VAULT_KEY_NAME}=op://Homelab/vault/key\n`);
  return {
    root,
    home,
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home },
    calls: () => readFileSync(calls, 'utf8').trim().split('\n'),
    environments: () => readFileSync(environments, 'utf8'),
  };
}

function configureFile(home: string, text: string, mode: number): string {
  const file = configureFilePath(xdgFolders({}, home).configuration);
  mkdirSync(join(home, '.config', 'spec-run'), { recursive: true });
  writeFileSync(file, text);
  chmodSync(file, mode);
  return file;
}

describe('secret source', { timeout: PROCESS_TEST_MS }, () => {
  it('secrets: 1password reads each op reference with op read, once, into memory', async () => {
    const op = opStandIn();
    const source = secretSource({ kind: '1password', env: op.env, referenceFile: join(op.root, 'references.env') });
    expect(await source.secret(VAULT_KEY_NAME)).toBe(VAULT_DUMMY);
    expect(await source.secret(VAULT_KEY_NAME)).toBe(VAULT_DUMMY);
    expect(await source.sshKey('op://Private/actor/private-key')).toBe(SSH_DUMMY);
    expect(op.calls()).toEqual(['read op://Homelab/vault/key', 'read op://Private/actor/private-key']);
    await expect(source.secret('GH_TOKEN')).rejects.toThrow(`references.env names no op:// reference for GH_TOKEN`);
  });

  it('secrets: a failed op read is tried again at the next read, and its error holds no value', async () => {
    const op = opStandIn();
    const source = secretSource({ kind: '1password', env: op.env });
    await expect(source.secret('op://Homelab/missing/key')).rejects.toThrow('no item');
    await expect(source.secret('op://Homelab/missing/key')).rejects.toThrow('no item');
    expect(op.calls()).toEqual(['read op://Homelab/missing/key', 'read op://Homelab/missing/key']);
  });

  it('secrets: the vault key reader reads SPEC_VAULT_KEY through the secret source', async () => {
    const op = opStandIn();
    const read = vaultKeyReader(secretSource({ kind: '1password', env: op.env, referenceFile: join(op.root, 'references.env') }));
    expect(op.calls).toThrow();
    expect(await read()).toBe(VAULT_DUMMY);
    expect(await read()).toBe(VAULT_DUMMY);
    expect(op.calls()).toEqual(['read op://Homelab/vault/key']);
  });

  it('secrets: file reads configure.env, and an SSH key from the key file it names', async () => {
    const op = opStandIn();
    const keyFile = join(op.home, '.ssh', 'actor_ed25519');
    mkdirSync(join(op.home, '.ssh'));
    writeFileSync(keyFile, `${SSH_DUMMY}\n`, { mode: 0o600 });
    configureFile(op.home, `# spec-run\n${VAULT_KEY_NAME}=${FILE_DUMMY}\nACTOR_SSH_KEY="~/.ssh/actor_ed25519"\n`, 0o600);
    const source = secretSource({ kind: 'file', env: op.env, home: op.home });
    expect(await source.secret(VAULT_KEY_NAME)).toBe(FILE_DUMMY);
    expect(await source.sshKey('ACTOR_SSH_KEY')).toBe(`${SSH_DUMMY}\n`);
    await expect(source.secret('GH_TOKEN')).rejects.toThrow(`${configureFilePath(xdgFolders({}, op.home).configuration)} names no GH_TOKEN`);
  });

  it('secrets: a readable configure.env is refused', async () => {
    const op = opStandIn();
    for (const mode of [0o644, 0o640, 0o604, 0o620, 0o602]) {
      const file = configureFile(op.home, `${VAULT_KEY_NAME}=${FILE_DUMMY}\n`, mode);
      const refused = secretSource({ kind: 'file', home: op.home }).secret(VAULT_KEY_NAME);
      await expect(refused).rejects.toThrow(`${file}: group or others may open it (mode ${mode.toString(8)}). Run chmod 600 ${file}`);
      await expect(refused).rejects.not.toThrow(FILE_DUMMY);
    }
  });

  it('secrets: no error of either source holds a secret value', async () => {
    const op = opStandIn();
    const keyFile = join(op.home, 'actor_key');
    writeFileSync(keyFile, `${SSH_DUMMY}\n`, { mode: 0o644 });
    configureFile(
      op.home,
      [`MISSING_KEY=/nowhere/${PATH_DUMMY}`, `LONG_KEY=/${PATH_DUMMY.repeat(200)}`, `FOLDER_KEY=${op.home}`, `OPEN_KEY=${keyFile}`, ''].join('\n'),
      0o600,
    );
    const file = secretSource({ kind: 'file', home: op.home });
    const failures: unknown[] = [];
    for (const name of ['MISSING_KEY', 'LONG_KEY', 'FOLDER_KEY', 'OPEN_KEY']) failures.push(await file.sshKey(name).catch((error: unknown) => error));
    const onePassword = secretSource({ kind: '1password', env: op.env, referenceFile: join(op.root, 'missing.env') });
    failures.push(await onePassword.secret('op://Homelab/leaky/key').catch((error: unknown) => error));
    failures.push(await onePassword.secret(VAULT_KEY_NAME).catch((error: unknown) => error));
    const messages = failures.map((failure) => (failure instanceof Error ? failure.message : 'no error'));
    expect(messages).toEqual([
      `${configureFilePath(xdgFolders({}, op.home).configuration)}: the key file that MISSING_KEY names cannot be read (ENOENT)`,
      `${configureFilePath(xdgFolders({}, op.home).configuration)}: the key file that LONG_KEY names cannot be read (ENAMETOOLONG)`,
      `${configureFilePath(xdgFolders({}, op.home).configuration)}: the key file that FOLDER_KEY names cannot be read (not a file)`,
      `${configureFilePath(xdgFolders({}, op.home).configuration)}: group or others may open the key file that OPEN_KEY names (mode 644). Run chmod 600 on it`,
      'op read failed for op://Homelab/leaky/key: [ERROR] item is archived',
      `${join(op.root, 'missing.env')}: the reference file cannot be read (ENOENT)`,
    ]);
    for (const failure of failures) {
      const shown = JSON.stringify(failure, Object.getOwnPropertyNames(failure as object));
      for (const dummy of [PATH_DUMMY, LEAKED_DUMMY, 'dummy-ssh-key-91c2', keyFile]) expect(shown).not.toContain(dummy);
    }
  });

  it('secrets: no secret in a child environment', async () => {
    const op = opStandIn();
    configureFile(op.home, `${VAULT_KEY_NAME}=${FILE_DUMMY}\n`, 0o600);
    const before = { ...process.env };
    const onePassword = secretSource({ kind: '1password', env: op.env, referenceFile: join(op.root, 'references.env') });
    const file = secretSource({ kind: 'file', home: op.home });
    const values = [await onePassword.secret(VAULT_KEY_NAME), await onePassword.sshKey('op://Private/actor/private-key'), await file.secret(VAULT_KEY_NAME)];
    expect(values).toEqual([VAULT_DUMMY, SSH_DUMMY, FILE_DUMMY]);
    expect(process.env).toEqual(before);
    const child = spawnSync('/usr/bin/env', [], { encoding: 'utf8' }).stdout;
    const opSaw = op.environments();
    for (const dummy of [VAULT_DUMMY, 'dummy-ssh-key-91c2', FILE_DUMMY]) {
      expect(child).not.toContain(dummy);
      expect(opSaw).not.toContain(dummy);
    }
  });
});
