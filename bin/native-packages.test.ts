import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { installPath } from '../src/lib/install-root/index.ts';

const SCRIPT = installPath('scripts', 'native-packages.ts');

it.each([['--os'], ['--os='], ['--cpu'], ['--cpu=']])('native packages refuse a bare or empty flag: %s', (flag) => {
  const answer = spawnSync(process.execPath, [SCRIPT, flag], { encoding: 'utf8' });

  expect({ status: answer.status, stdout: answer.stdout }).toEqual({ status: 1, stdout: '' });
  expect(answer.stderr).toContain('takes a value');
});
