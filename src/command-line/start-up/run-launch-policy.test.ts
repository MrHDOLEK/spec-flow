import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfiguration } from '#adapters/settings-files';
import { standInPlacesText } from '#adapters/settings-files/machine-places.fixture.ts';
import { runLaunchPolicy } from './run-launch-policy.ts';
import { wiringAdapters } from './wiring-adapters.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import type { ProfileStep } from '#processes/spec-flow/values';

const folders: string[] = [];

const ADAPTERS = await wiringAdapters();

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function scratch(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-tmp-places-')));
  folders.push(folder);
  return folder;
}

function policyOver(tmpRoot: string, home: string) {
  const { configuration } = loadConfiguration({ home, cwd: home, env: {} }, { userText: standInPlacesText(home, join(home, 'vault')) });
  return runLaunchPolicy({ configuration, env: {}, home, repository: home, tmpRoot }, ADAPTERS);
}

function step(specId: string, cwd: string, owner = 'postmortem'): ProfileStep {
  return { specId, owner, noteActor: owner, role: 'postmortem', cwd };
}

describe('tmp places', { timeout: PROCESS_TEST_MS }, () => {
  it('places: each run gets its own {tmp}, named by the spec ID, mode 700, also for two repositories with one folder name', () => {
    const root = scratch();
    const tmpRoot = join(root, 'spec-run');
    const first = join(root, 'repoA', 'app');
    const second = join(root, 'repoB', 'app');
    mkdirSync(first, { recursive: true });
    mkdirSync(second, { recursive: true });
    const policy = policyOver(tmpRoot, root);
    const one = policy.places(step('ZZ-1', first))['{tmp}'];
    expect(policy.places(step('ZZ-1', first))['{tmp}']).toBe(one);
    const other = policyOver(tmpRoot, root).places(step('ZZ-2', second))['{tmp}'];
    expect(other).not.toBe(one);
    expect(basename(one)).toMatch(/^ZZ-1-postmortem-/);
    expect(statSync(one).mode & 0o777).toBe(0o700);
    expect(statSync(tmpRoot).mode & 0o777).toBe(0o700);
  });

  it('places: a {tmp} root that is not a folder of this user is refused, and a loose one is closed to 700', () => {
    const root = scratch();
    const loose = join(root, 'loose');
    mkdirSync(loose, { mode: 0o755 });
    chmodSync(loose, 0o755);
    policyOver(loose, root).places(step('ZZ-1', root));
    expect(statSync(loose).mode & 0o777).toBe(0o700);
    const linked = join(root, 'linked');
    symlinkSync(loose, linked);
    expect(() => policyOver(linked, root).places(step('ZZ-1', root))).toThrow(`${linked} is not a folder of this user, so the run makes no {tmp} in it`);
  });

  it("places: the run removes its spec's {tmp} folders and leaves another spec's", () => {
    const root = scratch();
    const policy = policyOver(join(root, 'spec-run'), root);
    const mine = [policy.places(step('ZZ-1', root))['{tmp}'], policy.places(step('ZZ-1', root, 'qa'))['{tmp}']];
    const theirs = policy.places(step('ZZ-2', root))['{tmp}'];
    policy.removeTmp('ZZ-1');
    expect(mine.map((folder) => existsSync(folder))).toEqual([false, false]);
    expect(existsSync(theirs)).toBe(true);
    expect(policy.places(step('ZZ-1', root))['{tmp}']).not.toBe(mine[0]);
  });
});
