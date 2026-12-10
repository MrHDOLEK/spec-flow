import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { skillsFolderOf } from '#adapters/coding-agent';
import { toolRootRefusal } from '#adapters/settings-files';
import { standInPlacesText } from '#adapters/settings-files/machine-places.fixture.ts';
import { configuredSecretSource } from '#adapters/secret-store';
import { processWiring, specFlowPorts, userSettings } from '#command-line/start-up';
import { SecretRedactor } from '#lib/secret-redaction';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { standInObjects } from './run-claims.fixture.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type MovedPlace = { home: string; cwd: string; config: string; state: string; cache: string; data: string; env: NodeJS.ProcessEnv };

function movedPlace(): MovedPlace {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tool-folders-')));
  folders.push(root);
  const [home, cwd, config, state, cache, data] = ['home', 'repo', 'config', 'state', 'cache', 'data'].map((name) => join(root, name)) as [string, string, string, string, string, string];
  for (const folder of [home, cwd, join(root, 'notes'), join(config, 'spec-run')]) mkdirSync(folder, { recursive: true });
  const env = { HOME: home, XDG_CONFIG_HOME: config, XDG_STATE_HOME: state, XDG_CACHE_HOME: cache, XDG_DATA_HOME: data };
  return { home, cwd, config, state, cache, data, env };
}

describe('tool folders follow the XDG variables', { timeout: PROCESS_TEST_MS }, () => {
  it('the user file and the configure file live in the configuration root', async () => {
    const place = movedPlace();
    writeFileSync(join(place.config, 'spec-run', 'configure.env'), 'STAND_IN_TOKEN=moved\n', { mode: 0o600 });

    const settings = await userSettings({ home: place.home, cwd: place.cwd, env: place.env });
    const token = configuredSecretSource({ env: place.env, home: place.home, kind: 'file' }).secret('STAND_IN_TOKEN');

    expect(settings.file).toBe(join(place.config, 'spec-run', 'config.yaml'));
    await expect(token).resolves.toBe('moved');
  });

  it('the run reads its user file, keeps its store and progress log in the state root, and adds the skills folder of the data root', async () => {
    const place = movedPlace();
    writeFileSync(join(place.config, 'spec-run', 'config.yaml'), `limits:\n  permissionMinutes: 7\n${standInPlacesText(place.home, join(place.cwd, '..', 'notes'))}`);

    const wiring = await processWiring({ objects: standInObjects(), redactor: new SecretRedactor(), home: place.home, env: place.env, cwd: place.cwd });
    wiring.progress('ZZ-1').event({ at: new Date('2026-12-10T10:00:00.000Z'), subject: 'ZZ-1', stage: 'developer', step: 'work', what: 'moved' });

    expect({
      minutes: wiring.policy.permissionMinutes,
      store: wiring.storeUrl,
      state: wiring.stateFolder,
      browser: wiring.mastraAgent?.browserProfile,
      skills: wiring.policy.skillsFolder,
      progress: existsSync(join(place.state, 'spec-run', 'ZZ-1.progress.log')),
      home: readdirSync(place.home),
    }).toEqual({
      minutes: 7,
      store: `file:${join(place.state, 'spec-run', 'spec-run.db')}`,
      state: join(place.state, 'spec-run'),
      browser: join(place.state, 'spec-run', 'browser-profiles'),
      skills: join(place.data, 'spec-run', 'apm'),
      progress: true,
      home: [],
    });
  });

  it.each([
    ['XDG_CONFIG_HOME', 'configuration'],
    ['XDG_DATA_HOME', 'data'],
  ])('the run refuses %s inside a worktree, so an actor cannot write the %s root', async (variable, root) => {
    const place = movedPlace();
    writeFileSync(join(place.cwd, '.git'), 'gitdir: /elsewhere/.git/worktrees/repo\n');
    const inside = join(place.cwd, 'tool-root');
    mkdirSync(join(inside, 'spec-run'), { recursive: true });
    const env = { ...place.env, [variable]: inside };
    writeFileSync(join(variable === 'XDG_CONFIG_HOME' ? inside : place.config, 'spec-run', 'config.yaml'), standInPlacesText(place.home, join(place.cwd, '..', 'notes')));

    const wiring = processWiring({ objects: standInObjects(), redactor: new SecretRedactor(), home: place.home, env, cwd: place.cwd });

    await expect(wiring).rejects.toThrow(`${variable} puts the ${root} root ${inside} inside the repository ${place.cwd}: point ${variable} outside every repository and worktree`);
    expect(existsSync(join(place.state, 'spec-run'))).toBe(false);
  });

  it.each([
    {
      linked: 'a data root that links into the worktree',
      folder: (data: string) => join(data, 'spec-run'),
      real: (inside: string) => join(inside, 'spec-run'),
      link: (data: string, inside: string) => symlinkSync(inside, data),
    },
    {
      linked: 'the skills folder of the launch that links into the worktree',
      folder: (data: string) => skillsFolderOf(data),
      real: (inside: string) => inside,
      link: (data: string, inside: string) => {
        mkdirSync(dirname(skillsFolderOf(data)), { recursive: true });
        symlinkSync(inside, skillsFolderOf(data));
      },
    },
  ])('the run refuses $linked and names the linked folder', async ({ folder, real, link }) => {
    const place = movedPlace();
    writeFileSync(join(place.cwd, '.git'), 'gitdir: /elsewhere/.git/worktrees/repo\n');
    const inside = join(place.cwd, 'tool-root');
    mkdirSync(inside);
    link(place.data, inside);
    writeFileSync(join(place.config, 'spec-run', 'config.yaml'), standInPlacesText(place.home, join(place.cwd, '..', 'notes')));

    const wiring = processWiring({ objects: standInObjects(), redactor: new SecretRedactor(), home: place.home, env: place.env, cwd: place.cwd });

    await expect(wiring).rejects.toThrow(
      `the data folder ${folder(place.data)} leads through a link to ${real(inside)} inside the repository ${place.cwd}: move it out of the repository, or point XDG_DATA_HOME outside every repository and worktree`,
    );
  });

  it('refuses a configuration folder that a dotfiles tool links into its repository, with XDG_CONFIG_HOME at its default', () => {
    const place = movedPlace();
    const dotfiles = join(place.home, 'dotfiles');
    const stowed = join(dotfiles, 'spec-run', '.config', 'spec-run');
    mkdirSync(join(dotfiles, '.git'), { recursive: true });
    mkdirSync(stowed, { recursive: true });
    const defaultRoot = join(place.home, '.config');
    mkdirSync(defaultRoot);
    symlinkSync(stowed, join(defaultRoot, 'spec-run'));

    const refusal = toolRootRefusal({ HOME: place.home, XDG_CONFIG_HOME: defaultRoot }, place.home);

    expect(refusal).toBe(
      `the configuration folder ${join(defaultRoot, 'spec-run')} leads through a link to ${stowed} inside the repository ${dotfiles}: move it out of the repository, or point XDG_CONFIG_HOME outside every repository and worktree`,
    );
  });

  it('the places refusal of config check names a tool root inside a worktree first, as the run does', async () => {
    const place = movedPlace();
    writeFileSync(join(place.cwd, '.git'), 'gitdir: /elsewhere/.git/worktrees/repo\n');
    const inside = join(place.cwd, 'tool-root');
    mkdirSync(join(inside, 'spec-run'), { recursive: true });
    const env = { ...place.env, XDG_CONFIG_HOME: inside };
    const settings = await userSettings({ home: place.home, cwd: place.cwd, env });

    const refusal = settings.placesRefusal();

    expect(refusal).toBe(`XDG_CONFIG_HOME puts the configuration root ${inside} inside the repository ${place.cwd}: point XDG_CONFIG_HOME outside every repository and worktree`);
  });

  it('skips a relative XDG root, which the tool ignores', () => {
    const place = movedPlace();
    writeFileSync(join(place.cwd, '.git'), 'gitdir: /elsewhere/.git/worktrees/repo\n');
    const homeInside = join(place.cwd, 'home');

    const refusal = toolRootRefusal({ XDG_CONFIG_HOME: 'repo/tool-root', XDG_DATA_HOME: 'repo/tool-root' }, homeInside);

    expect(refusal).toBeUndefined();
  });
});

describe('board lock: follows XDG_CACHE_HOME', () => {
  it('takes the board lock in spec-flow under the cache root', async () => {
    const place = movedPlace();
    const ports = await specFlowPorts({ commands: { run: async () => '' }, cwd: place.cwd, env: place.env, notes: () => ({ backend: 'obsidian', vault: 'Manager' }) });

    const held = await ports.locks.board(async () => existsSync(join(place.cache, 'spec-flow', 'board-Manager.lock')));

    expect(held).toBe(true);
  });
});
