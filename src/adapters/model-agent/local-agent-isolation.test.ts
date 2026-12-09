import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalSandbox } from '@mastra/core/workspace';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentProfile } from '#engine/values';
import { agentOf, profileOf, seen, shell, type Spot, spotOf } from './agent-spot.fixture.ts';
import { ACCEPTED_RISK_LINE, claudeTmpRoot, localAgentSandbox, RUN_TMP_FOLDER } from './local-agent-sandbox.ts';
import type { ScriptedTurn } from './stand-in-model.fixture.ts';
import { KEYCHAIN_SERVICES, runSeatbeltProfile } from './seatbelt-profile.ts';

const AGENT_TEST_MS = 60_000;
const MASTRA_MARKER = '; mastra-generated-profile (regenerated on every start)';
const ON_MACOS = process.platform === 'darwin';
const HOST_TEXT = 'a host file outside the sandbox';
const RAN_MARK = 'ran-in-the-sandbox';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function isolatedAgent(spot: Spot, turns: readonly ScriptedTurn[]) {
  return agentOf(spot, turns, { host: { localSandbox: localAgentSandbox } });
}

describe('local isolation', () => {
  it(
    'isolation: the shell reaches no network',
    async () => {
      const agent = isolatedAgent(spotOf(), [[shell('curl -s -m 3 https://example.com >/dev/null; echo "curl=$?"')], [{ text: 'done' }]]);
      expect(await agent.go()).toMatchObject({ kind: 'ended' });
      expect(seen(agent.prompts.slice(1, 2))).toContain('curl=');
      expect(seen(agent.prompts.slice(1, 2))).not.toContain('curl=0');
    },
    AGENT_TEST_MS,
  );

  it(
    'isolation: seatbelt on macOS reads host files and says so, bubblewrap on Linux hides them',
    async () => {
      const spot = spotOf();
      const hostFile = join(spot.root, 'host.txt');
      writeFileSync(hostFile, HOST_TEXT);
      const agent = isolatedAgent(spot, [[shell(`cat ${hostFile}`)], [{ text: 'done' }]]);
      expect(await agent.go()).toMatchObject({ kind: 'ended', text: 'done' });
      expect(seen(agent.prompts.slice(1, 2)).includes(HOST_TEXT)).toBe(ON_MACOS);
      expect(agent.run.lines).toEqual(ON_MACOS ? [`researcher: ${ACCEPTED_RISK_LINE}`] : []);
    },
    AGENT_TEST_MS,
  );

  it(
    'isolation: the shell writes its own tmp, but neither another actor tmp nor the Claude Code tmp',
    async () => {
      const spot = spotOf();
      const other = join(realpathSync(tmpdir()), RUN_TMP_FOLDER, `ZZ-9-analyst-${randomBytes(4).toString('hex')}`);
      mkdirSync(other, { recursive: true });
      cleanups.push(() => rmSync(other, { recursive: true, force: true }));
      const claudeProbe = join(claudeTmpRoot(), `spec-run-probe-${randomBytes(4).toString('hex')}`);
      cleanups.push(() => rmSync(claudeProbe, { force: true }));
      const agent = isolatedAgent(spot, [[shell(`echo planted > ${other}/planted; echo planted > ${claudeProbe}; echo own > "$TMPDIR/own"; cat "$TMPDIR/own"`)], [{ text: 'done' }]]);
      expect(await agent.go()).toMatchObject({ kind: 'ended' });
      expect(existsSync(join(other, 'planted'))).toBe(false);
      expect(existsSync(claudeProbe)).toBe(false);
      expect(seen(agent.prompts.slice(1, 2))).toContain('own');
    },
    AGENT_TEST_MS,
  );

  it(
    'isolation: the shell cannot write the git folder',
    async () => {
      const spot = spotOf();
      const agent = isolatedAgent(spot, [[shell(`echo planted > ${join(spot.main, '.git', 'planted')}; echo ${RAN_MARK}`)], [{ text: 'done' }]]);
      expect(await agent.go()).toMatchObject({ kind: 'ended' });
      expect(seen(agent.prompts.slice(1, 2))).toContain(RAN_MARK);
      expect(existsSync(join(spot.main, '.git', 'planted'))).toBe(false);
    },
    AGENT_TEST_MS,
  );

  it(
    'isolation: the shell writes only where the profile allows',
    async () => {
      const spot = spotOf();
      const base = profileOf();
      const reader: AgentProfile = { ...base, tools: ['Read', 'Bash'], sandbox: { ...base.sandbox, write: ['{tmp}'] } };
      const agent = isolatedAgent(spot, [[shell('echo planted > planted.txt; echo own > "$TMPDIR/own"; cat "$TMPDIR/own"')], [{ text: 'done' }]]);
      expect(await agent.go(reader)).toMatchObject({ kind: 'ended' });
      expect(existsSync(join(spot.worktree, 'planted.txt'))).toBe(false);
      expect(seen(agent.prompts.slice(1, 2))).toContain('own');
    },
    AGENT_TEST_MS,
  );

  it.runIf(ON_MACOS)('isolation: the seatbelt profile holds no keychain services, on macOS', async () => {
    const spot = spotOf();
    const generated = join(spot.root, 'mastra.sb');
    const paths = { readOnly: true, readWritePaths: [spot.tmp], denyWritePaths: [join(spot.main, '.git'), join(spot.worktree, '.git')] };
    const sandbox = new LocalSandbox({ workingDirectory: spot.worktree, isolation: 'seatbelt', nativeSandbox: { allowNetwork: false, ...paths, seatbeltProfilePath: generated } });
    await sandbox.start();
    await sandbox.destroy();
    const mastra = readFileSync(generated, 'utf8').split('\n');
    const ours = runSeatbeltProfile(spot.worktree, paths);
    for (const service of KEYCHAIN_SERVICES) expect(ours).not.toContain(service);
    expect(ours).not.toContain(MASTRA_MARKER);
    expect(ours.split('\n')).toEqual(mastra.filter((line) => line !== MASTRA_MARKER && !KEYCHAIN_SERVICES.some((service) => line.includes(service))));
  });
});
