import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main, type CliDeps } from '../cli.ts';
import { notePath } from '#processes/spec-flow/values';
import { type FlowParts, processWiring, StaleLines } from '#command-line/start-up';
import { ScriptedTerminal } from './actor-script.fixture.ts';
import { Mastra } from '@mastra/core';
import { useHost, workflowResult } from '#bridges/workflow-host';
import { localRunHost } from '#command-line/start-up';
import { specRunWorkflows } from '#command-line/start-up';
import { folderVault } from '#adapters/notes-folder/folder-vault.fixture.ts';
import { standInPlacesText } from '#adapters/settings-files/machine-places.fixture.ts';
import type { DocumentCommands } from '#engine/io';
import { type ToolScript, toolLaunch } from './tool-launch.fixture.ts';
import { processObjects, vaultFlowParts } from '#command-line/start-up';
import { SecretRedactor } from '#lib/secret-redaction';
import { launchedRunners } from './launched-runners.fixture.ts';
import type { LaunchStep, LocalWiring } from '#command-line/start-up';
import { COMMIT_IDENTITY } from '#lib/git-commands/commit-identity.fixture.ts';

const { specRun } = await specRunWorkflows();

export const SCENE_HOOK = [
  '# Specs',
  '',
  '## Project hook',
  '',
  '- **ID prefix:** ZZ',
  '- **Plans:** none. The spec file is the plan.',
  '- **Worktree:** no',
  '',
].join('\n');

export const QUIET_GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=spec-run test', '-c', 'user.email=spec-run@test.invalid'];

export function quietGit(dir: string, args: string[]): string {
  const answer = spawnSync('git', ['-C', dir, ...QUIET_GIT, ...args], { encoding: 'utf8' });
  if (answer.status !== 0) throw new Error(`git ${args.join(' ')}: ${answer.stderr}`);
  return answer.stdout.trim();
}

export type CliAnswer = { code: number; out: string[]; err: string[] };

export type VaultScene = {
  root: string;
  repo: string;
  vault: string;
  home: string;
  env: NodeJS.ProcessEnv;
  commands: DocumentCommands;
  vaultWrites: string[];
  launches: LaunchStep[];
  calls: string[];
  script: ToolScript | undefined;
  printed: string[];
  stale: StaleLines;
  parts(cwd?: string): FlowParts;
  cli(argv: string[], options?: { terminal?: ScriptedTerminal; cwd?: string; desk?: LocalWiring['desk'] }): Promise<CliAnswer>;
  vaultText(path: string): string;
  note(ticketFolder: string, actor: string): string;
  cleanUp(): void;
};

const WRITES = new Set(['create', 'delete', 'append']);

function sceneSettings(home: string, vault: string): string {
  return `desk:\n  on: false\n${standInPlacesText(home, vault)}`;
}

export function vaultScene(script?: ToolScript): VaultScene {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-join-')));
  const repo = join(root, 'repo');
  const vault = join(root, 'Manager');
  const home = join(root, 'home');
  for (const folder of [join(repo, 'docs', 'specs'), vault, join(home, '.config', 'spec-run')]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), sceneSettings(home, vault));
  writeFileSync(join(repo, 'docs', 'specs', 'README.md'), SCENE_HOOK);
  quietGit(root, ['init', '-q', '-b', 'main', repo]);
  quietGit(repo, ['add', '-A']);
  quietGit(repo, ['commit', '-q', '-m', 'hook']);
  const env: NodeJS.ProcessEnv = { HOME: home, SPEC_LOCK_DIR: join(root, 'locks'), SPEC_VAULT: 'Manager', PATH: process.env.PATH, ...COMMIT_IDENTITY };
  const vaultWrites: string[] = [];
  const folder = folderVault(vault);
  const commands: DocumentCommands = {
    run(command, params) {
      if (WRITES.has(command)) vaultWrites.push(`${command} ${String(params.path ?? '')}`);
      return folder.run(command, params);
    },
  };
  const scene: VaultScene = {
    root,
    repo,
    vault,
    home,
    env,
    commands,
    vaultWrites,
    launches: [],
    calls: [],
    script,
    printed: [],
    stale: new StaleLines((line) => scene.printed.push(`stale outside a run: ${line}`)),
    parts: (cwd = repo) => vaultFlowParts({ commands, cwd, env, retryMs: 0, lockWaitMs: 20, notes: () => ({ backend: 'obsidian', vault: 'Manager' }) }),
    async cli(argv, options = {}) {
      const parts = scene.parts(options.cwd);
      const wiring = {
        ...(await processWiring({
          objects: processObjects(),
          redactor: new SecretRedactor(),
          parts,
          terminal: options.terminal ?? new ScriptedTerminal([], false),
          home,
          env,
          cwd: options.cwd ?? repo,
          print: (line) => scene.printed.push(line),
          stale: scene.stale,
        })),
        runners: launchedRunners(toolLaunch(scene.launches, scene.calls, (act) => scene.script?.(act) ?? Promise.resolve(undefined))),
        ...(options.desk === undefined ? {} : { desk: options.desk }),
      };
      const out: string[] = [];
      const err: string[] = [];
      const deps: CliDeps = {
        store: () => wiring.store,
        claims: () => wiring.claims,
        flow: parts,
        runSpec: (request) => {
          useHost(async () => localRunHost(wiring));
          return workflowResult(new Mastra({ workflows: { specRun }, logger: false }), request, repo);
        },
        runProcess: async () => {
          throw new Error('not used');
        },
        ownerTerminal: async () => wiring.terminal,
        serveSession: async () => 1,
        installMachine: async () => false,
        env,
        cwd: options.cwd ?? repo,
        print: (line) => out.push(line),
        warn: (line) => err.push(line),
        redactor: new SecretRedactor(),
      };
      try {
        return { code: await main(argv, deps), out, err };
      } finally {
        wiring.stores.close();
      }
    },
    vaultText: (path) => readFileSync(join(vault, path), 'utf8'),
    note: (ticketFolder, actor) => readFileSync(join(vault, notePath(ticketFolder, actor)), 'utf8'),
    cleanUp: () => rmSync(root, { recursive: true, force: true }),
  };
  return scene;
}
