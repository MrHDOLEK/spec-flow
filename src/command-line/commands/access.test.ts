import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type CliDeps, EXIT, main } from '../../cli.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { SecretRedactor } from '#lib/secret-redaction';
import { INSTALL_ROOT } from '#lib/install-root';
import { memoryRunStore } from '#processes/spec-flow/storage/run-store.fixture.ts';
import { standInClaims } from '../../run-continuity/run-claims.fixture.ts';
import { standInPlacesText } from '#adapters/settings-files/machine-places.fixture.ts';
import { skillsIn } from '#adapters/coding-agent/held-skills.fixture.ts';

const PUBLIC_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEWB15694a/gkyT5mK9unPSSMfCfDqA0OjJIpqz8F2FI zz-access-test';
const FINGERPRINT = 'SHA256:Kr4QXjmalXYMjScf3HmS18Bd1Tr/h46EjOuEGWtJpi8';
const DUMMY = 'zz-dummy-access-value-4711';

function settingsText(home: string, lines: readonly string[]): string {
  return `${lines.join('\n')}${standInPlacesText(home, join(home, 'notes'))}`;
}

function accessScene() {
  const root = mkdtempSync(join(tmpdir(), 'spec-run-access-'));
  const home = join(root, 'home');
  const repo = join(root, 'repo');
  mkdirSync(join(repo, '.git'), { recursive: true });
  mkdirSync(join(home, '.config', 'spec-run'), { recursive: true });
  mkdirSync(join(home, 'keys'));
  skillsIn(join(home, '.claude', 'skills'));
  writeFileSync(join(home, 'keys', 'qa.pub'), `${PUBLIC_KEY}\n`);
  writeFileSync(join(home, '.config', 'spec-run', 'configure.env'), 'QA_KEY=~/keys/qa\n', { mode: 0o600 });
  writeFileSync(
    join(home, '.config', 'spec-run', 'config.yaml'),
    settingsText(home, ['secrets:', '  source: file', 'actors:', '  qa:', '    environment: ["ZZ_DUMMY"]', '    credentials:', '      sshKey: QA_KEY', '    browser:', '      hosts: ["localhost:5173"]', '']),
  );
  writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: ['Bash(curl *)'] } }));
  const out: string[] = [];
  const err: string[] = [];
  const unused = () => {
    throw new Error('not used');
  };
  const deps: CliDeps = {
    store: () => memoryRunStore(),
    claims: () => standInClaims(tmpdir()),
    flow: { record: unused, actorServer: unused, newSpec: unused, board: unused, specKnown: unused, projectHook: async () => undefined, boardInitMissing: async () => ({ lines: [], refusal: undefined }) },
    runSpec: unused,
    runProcess: unused,
    ownerTerminal: async () => {
      throw new Error('no owner terminal here');
    },
    serveSession: unused,
    installMachine: unused,
    env: { HOME: home, ZZ_DUMMY: DUMMY, SPEC_RUN_CLAUDE_HOME: join(home, '.claude') },
    cwd: repo,
    print: (line) => out.push(line),
    warn: (line) => err.push(line),
    redactor: new SecretRedactor(),
  };
  return { home, repo, out, err, deps };
}

describe('access', { timeout: PROCESS_TEST_MS }, () => {
  it("access: lists the runner, account, rules, settings denies, paths, servers, names and the key's fingerprint, never a value", async () => {
    const scene = accessScene();
    expect(await main(['access', 'qa', '--json'], scene.deps)).toBe(EXIT.done);
    expect(scene.err).toEqual([]);
    const text = scene.out.join('\n');
    expect(text).not.toContain(DUMMY);
    const listed = JSON.parse(text);
    expect(listed).toMatchObject({ actor: 'qa', runner: 'claude-code', account: 'default', sandbox: 'local', browserHosts: ['localhost:5173'] });
    expect(listed.deny).toEqual(expect.arrayContaining(['Bash(git push --force *)']));
    expect(listed.settingsDeny).toEqual([{ file: join(scene.home, '.claude', 'settings.json'), deny: ['Bash(curl *)'] }]);
    expect(listed.write).toEqual(expect.arrayContaining([join(scene.repo, 'docs', 'specs'), '{tmp}']));
    expect(listed.outside).toEqual(expect.arrayContaining(['git push *']));
    expect(listed.servers.map((server: { name: string; kind: string }) => `${server.name} ${server.kind}`)).toEqual(['spec-run in process', 'browser in process']);
    expect(listed.servers[0].tools).toEqual(expect.arrayContaining(['note_log', 'ask_owner']));
    expect(listed.servers[1].tools).toEqual(expect.arrayContaining(['browser_goto']));
    expect(listed.servers[1].tools).not.toContain('browser_evaluate');
    expect(listed.environment).toEqual(expect.arrayContaining(['ZZ_DUMMY', 'PATH']));
    expect(listed.sshKey).toEqual({ name: 'QA_KEY', fingerprint: FINGERPRINT });
    expect(await main(['access', 'qa'], scene.deps)).toBe(EXIT.done);
    expect(scene.out.join('\n')).toContain(`ssh key: QA_KEY ${FINGERPRINT}`);
    expect(scene.out.join('\n')).not.toContain(DUMMY);
  });

  it('access: names the permission mode a launch would use and what it hands to Claude Code', async () => {
    const scene = accessScene();
    expect(await main(['access', 'analyst'], scene.deps)).toBe(EXIT.done);
    expect(scene.out).toContain('permission mode: ask (Claude Code permissionMode default)');
    scene.out.length = 0;
    writeFileSync(join(scene.home, '.config', 'spec-run', 'config.yaml'), settingsText(scene.home, ['permissions:', '  start: boundary', '  highest: boundary', '']));
    expect(await main(['access', 'analyst', '--json'], scene.deps)).toBe(EXIT.done);
    expect(JSON.parse(scene.out.join('\n')).permissionMode).toBe('boundary (Claude Code permissionMode bypassPermissions with allowDangerouslySkipPermissions)');
  });

  it("access: an actor on another account lists the deny rules of that account's Claude home", async () => {
    const scene = accessScene();
    mkdirSync(join(scene.home, '.claude-work'));
    writeFileSync(join(scene.home, '.claude-work', 'settings.json'), JSON.stringify({ permissions: { deny: ['Bash(wget *)'] } }));
    writeFileSync(join(scene.home, '.config', 'spec-run', 'config.yaml'), settingsText(scene.home, ['accounts:', '  work:', '    home: ~/.claude-work', 'actors:', '  analyst:', '    account: work', '']));
    expect(await main(['access', 'analyst', '--json'], scene.deps)).toBe(EXIT.done);
    const listed = JSON.parse(scene.out.join('\n'));
    expect(listed.account).toBe('work');
    expect(listed.settingsDeny).toEqual([{ file: join(scene.home, '.claude-work', 'settings.json'), deny: ['Bash(wget *)'] }]);
  });

  it('access: names the sandbox kind and its origin', async () => {
    const scene = accessScene();
    const userFile = join(scene.home, '.config', 'spec-run', 'config.yaml');
    const shown = async (actor: string) => {
      scene.out.length = 0;
      expect(await main(['access', actor], scene.deps)).toBe(EXIT.done);
      return scene.out.filter((line) => line.startsWith('sandbox: '));
    };

    const defaults = await shown('analyst');
    writeFileSync(userFile, settingsText(scene.home, ['sandbox:', '  kind: host', 'actors:', '  developer:', '    sandbox:', '      kind: local', '']));
    const [machine, profile] = [await shown('analyst'), await shown('developer')];
    scene.out.length = 0;
    await main(['access', 'analyst', '--json'], scene.deps);
    const listed = JSON.parse(scene.out.join('\n'));

    const lineOf = (text: string) => text.replace(/:\d+\)?$/, (end) => end.replace(/\d+/, 'N'));
    expect(defaults.map(lineOf)).toEqual([`sandbox: local (the machine setting sandbox.kind in ${join(INSTALL_ROOT, 'config', 'defaults.yaml')}:N)`]);
    expect([...machine, ...profile]).toEqual([`sandbox: host (the machine setting sandbox.kind in ${userFile}:2)`, `sandbox: local (the profile's own sandbox.kind in ${userFile}:6)`]);
    expect({ sandbox: listed.sandbox, sandboxOrigin: listed.sandboxOrigin }).toEqual({ sandbox: 'host', sandboxOrigin: `the machine setting sandbox.kind in ${userFile}:2` });
  });

  it('access: names the WebFetch reach of the public web entry under local and under host', async () => {
    const scene = accessScene();
    const userFile = join(scene.home, '.config', 'spec-run', 'config.yaml');
    const reach = async (kind: string, domains: string) => {
      writeFileSync(userFile, settingsText(scene.home, ['actors:', '  qa:', '    sandbox:', `      kind: ${kind}`, `      domains: ${domains}`, '']));
      scene.out.length = 0;
      await main(['access', 'qa'], scene.deps);
      const lines = scene.out.filter((line) => line.startsWith('WebFetch: ') || line.startsWith('domains: '));
      scene.out.length = 0;
      await main(['access', 'qa', '--json'], scene.deps);
      return { lines, json: JSON.parse(scene.out.join('\n')).webFetch };
    };

    const shown = [await reach('local', '["*", "registry.npmjs.org"]'), await reach('host', '["*"]'), await reach('local', '["registry.npmjs.org"]')];

    expect(shown).toEqual([
      {
        lines: ['domains: registry.npmjs.org', 'WebFetch: every public web host except git hosts; the shell keeps its list'],
        json: 'every public web host except git hosts; the shell keeps its list',
      },
      { lines: ['domains: none', 'WebFetch: every public web host except git hosts; the shell has no sandbox'], json: 'every public web host except git hosts; the shell has no sandbox' },
      { lines: ['domains: registry.npmjs.org'], json: undefined },
    ]);
  });

  it('access: names no WebFetch reach for an actor on a runner without WebFetch', async () => {
    const scene = accessScene();
    writeFileSync(
      join(scene.home, '.config', 'spec-run', 'config.yaml'),
      settingsText(scene.home, ['actors:', '  qa:', '    runner: mastra-agent', '    model: anthropic/claude-sonnet-4-5', '    sandbox:', '      domains: ["*"]', '']),
    );

    await main(['access', 'qa', '--json'], scene.deps);

    const listed = JSON.parse(scene.out.join('\n'));
    expect({ runner: listed.runner, webFetch: listed.webFetch }).toEqual({ runner: 'mastra-agent', webFetch: undefined });
  });
});
