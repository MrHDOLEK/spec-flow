import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { INSTALL_ROOT, installPath } from '#lib/install-root';
import { COMPUTED_IMPORT_SCOPE, HERITAGE_SCOPE, PLUGIN_CHECKS, PORT_ONLY_SCOPE, PROCESS_LITERAL_WORDS, RUNNER_CALL_SCOPE, STATE_WRITE_SCOPE } from './boundary-map.ts';
import { computedImports, foreignHeritage, globalProcessUses, missingToolPaths, runnerStarts, type SourceFile, sourceFiles, stateWrites } from './code-checks.ts';
import { placeExclusions } from './place-exclusions.ts';
import { pluginEntry } from './plugin-scopes.ts';

type PluginSample = { readonly check: number; readonly text: string; readonly refused: boolean };

const BIOME = installPath('node_modules', '.bin', 'biome');
const PLUGIN_LINE = /^::error title=plugin,file=([^,]+),.*::Check (\d+):/;
const E = 'src/core/process-engine';
const REPORTED_LINE = /^[^:]+:(\d+) /;

const PLUGIN_SAMPLES: readonly PluginSample[] = [
  { check: 7, text: 'export const at = Date.now();', refused: true },
  { check: 7, text: 'export const at = new Date();', refused: true },
  { check: 7, text: 'export const pick = Math.random();', refused: true },
  { check: 7, text: 'setTimeout(() => {}, 1);', refused: true },
  { check: 7, text: 'setInterval(() => {}, 1);', refused: true },
  { check: 7, text: 'export const epoch = new Date(0);', refused: false },
  { check: 7, text: 'export const at = (clock: { now(): number }) => clock.now();', refused: false },
  ...PROCESS_LITERAL_WORDS.map((word) => ({ check: 12, text: `export const word = '${word}';`, refused: true })),
  { check: 12, text: "export const line = 'work written';", refused: true },
  { check: 12, text: 'export const line = `close`;', refused: true },
  { check: 12, text: "export const word = 'specification';", refused: false },
  { check: 12, text: "export type Kind = 'spec';", refused: false },
  { check: 15, text: "vi.mock('node:fs');", refused: true },
  { check: 15, text: "vi.doMock('node:fs', () => ({}));", refused: true },
  { check: 15, text: 'export const spy = vi.fn();', refused: false },
];

const PROCESS_SAMPLES: readonly (SourceFile & { lines: readonly number[] })[] = [
  { path: `${E}/operators/process-sample-1.ts`, text: 'export const home = process.env.HOME;', lines: [1] },
  { path: `${E}/operators/process-sample-2.ts`, text: 'export function stop() { process.exit(1); }', lines: [1] },
  { path: `${E}/operators/process-sample-3.ts`, text: 'export const host = process;', lines: [1] },
  { path: `${E}/operators/process-sample-4.ts`, text: 'export const home = globalThis.process.env.HOME;', lines: [1] },
  { path: `${E}/operators/process-sample-5.ts`, text: 'export function steps(process: { steps: string[] }) { return process.steps; }', lines: [] },
  { path: `${E}/operators/process-sample-6.ts`, text: 'export const steps = (process: { steps: string[] }) => process.steps;', lines: [] },
  { path: `${E}/operators/process-sample-7.ts`, text: 'export class Turn { constructor(process: { id: string }) { this.id = process.id; } id: string; }', lines: [] },
  { path: `${E}/operators/process-sample-8.ts`, text: 'const process = { steps: [] as string[] };\nexport const steps = process.steps;', lines: [] },
  { path: `${E}/operators/process-sample-9.ts`, text: 'export function name(process: { id: string }) { return process.id; }\nexport const home = process.env.HOME;', lines: [2] },
  { path: `${E}/operators/process-sample-10.ts`, text: 'function local() { const process = 1; return process; }\nexport const home = process.env.HOME;', lines: [2] },
  { path: `${E}/operators/process-sample-11.ts`, text: 'try { local(); } catch (process) { console.log(process); }\nexport const home = process.env.HOME;', lines: [2] },
  { path: `${E}/operators/process-sample-12.ts`, text: 'export function f(x = process.env.HOME) { return x; }', lines: [1] },
  { path: `${E}/operators/process-sample-13.ts`, text: 'export const host = { process };', lines: [1] },
  { path: `${E}/operators/process-sample-14.ts`, text: "import process from 'node:process';\nexport const home = process.env.HOME;", lines: [1] },
  { path: `${E}/operators/process-sample-15.ts`, text: "import { env } from 'node:process';\nexport const home = env.HOME;", lines: [1] },
  { path: `${E}/operators/process-sample-16.ts`, text: 'export const ids = (list: { id: string }[]) => list.map(process => process.id);', lines: [] },
  { path: `${E}/operators/process-sample-17.ts`, text: 'export function first(list: { id: string }[]) { for (const process of list) return process.id; }', lines: [] },
  { path: `${E}/operators/process-sample-18.ts`, text: 'export const word = { process: 1 }.process;\nexport type Holder = { process: string };', lines: [] },
  { path: `${E}/operators/process-sample-19.ts`, text: 'declare const process: { exit(): void };\nprocess.exit();', lines: [2] },
  { path: `${E}/operators/process-sample-20.ts`, text: 'declare global { var process: { exit(): void }; }\nprocess.exit();', lines: [2] },
  { path: `${E}/operators/process-sample-21.ts`, text: "declare module 'x' { var process: number; }\nexport const home = process.env.HOME;", lines: [2] },
  { path: `${E}/operators/process-sample-22.ts`, text: 'export const home = global.process.env.HOME;', lines: [1] },
  { path: `${E}/operators/process-sample-23.ts`, text: 'const { process } = globalThis;\nexport const home = process.env.HOME;', lines: [1] },
  { path: `${E}/operators/process-sample-24.ts`, text: 'const { process: host } = global;\nexport const home = host.env.HOME;', lines: [1] },
  { path: `${E}/operators/process-sample-25.ts`, text: 'export class Store { static { var process = 1; } }\nexport const home = process.env.HOME;', lines: [2] },
  { path: `${E}/operators/process-sample-26.ts`, text: 'export function f(a = process.env.HOME) { var process = 1; return a; }', lines: [1] },
  { path: `${E}/operators/process-sample-27.ts`, text: 'export function f() { switch (process.platform) { default: let process = 1; return process; } }', lines: [1] },
  { path: `${E}/operators/process-sample-28.ts`, text: 'function mark(..._args: unknown[]) { return () => {}; }\nexport class Turn { @mark(process.env) run() {} }', lines: [2] },
  { path: `${E}/operators/process-sample-29.ts`, text: 'function mark(..._args: unknown[]) { return () => {}; }\nexport class Turn { @mark(process.env) id = 1; }', lines: [2] },
  { path: `${E}/operators/process-sample-30.ts`, text: 'export function f() { process.exit(); if (true) { var process = { exit() {} }; } }', lines: [] },
  { path: `${E}/operators/process-sample-31.ts`, text: "import process from 'process';\nexport const home = process.env.HOME;", lines: [1] },
  { path: `${E}/operators/process-sample-32.ts`, text: "export const home = globalThis['process'].env.HOME;", lines: [1] },
  { path: `${E}/operators/process-sample-33.ts`, text: 'export function f() { process: for (;;) { break process; } }', lines: [] },
  { path: `${E}/operators/process-sample-34.ts`, text: 'export class Turn { home = process.env.HOME; }', lines: [1] },
  { path: `${E}/operators/process-sample-35.ts`, text: 'export class Turn { static { process.exit(); } }', lines: [1] },
  { path: `${E}/operators/process-sample-36.ts`, text: 'export function f() { { let process = 1; } return process.env.HOME; }', lines: [1] },
  { path: `${E}/operators/process-sample-37.ts`, text: 'export const host = () => import(`node:process`);', lines: [1] },
  { path: `${E}/operators/process-sample-38.ts`, text: 'export { process };', lines: [1] },
  { path: `${E}/operators/process-sample-39.ts`, text: 'export const home = (globalThis as any).process.env.HOME;', lines: [1] },
  { path: `${E}/operators/process-sample-40.ts`, text: 'export const home = (globalThis).process.env.HOME;', lines: [1] },
  { path: `${E}/operators/process-sample-41.ts`, text: 'export const home = globalThis!.process.env.HOME;', lines: [1] },
  { path: `${E}/operators/process-sample-42.ts`, text: 'export const home = (0, globalThis).process.env.HOME;', lines: [1] },
  { path: `${E}/operators/process-sample-43.ts`, text: 'const { process: host } = globalThis as typeof globalThis;\nexport const home = host.env.HOME;', lines: [1] },
  { path: `${E}/operators/process-sample-44.ts`, text: 'export const home = process.env.HOME!;', lines: [1] },
  { path: `${E}/operators/process-sample-45.ts`, text: 'export const key = process.env.X as string;', lines: [1] },
  { path: `${E}/operators/process-sample-46.ts`, text: 'function mark(..._args: unknown[]) { return () => {}; }\n@mark(process.env) export class Turn {}', lines: [2] },
  { path: `${E}/operators/process-sample-47.ts`, text: 'export const table = { [process.platform]: 1 };', lines: [1] },
  { path: `${E}/operators/process-sample-48.ts`, text: 'export class Turn { [process.platform]() {} }', lines: [1] },
  { path: `${E}/operators/process-sample-49.ts`, text: 'export const pick = (t: Record<string, number>) => t[process.platform];', lines: [1] },
  { path: `${E}/operators/process-sample-50.ts`, text: 'export function f(t: Record<string, number>) { const { [process.platform]: value } = t; return value; }', lines: [1] },
  { path: `${E}/operators/process-sample-51.ts`, text: 'export const load = () => import(process.env.MODULE as string);', lines: [1] },
  { path: `${E}/operators/process-sample-52.ts`, text: "export const load = () => import('./cards.ts', { with: { type: process.env.T as string } });", lines: [1] },
  { path: `${E}/operators/process-sample-53.ts`, text: 'const g = globalThis;\nexport const home = g.process.env.HOME;', lines: [1] },
  { path: `${E}/operators/process-sample-54.ts`, text: 'export const all = { ...globalThis };', lines: [1] },
  { path: `${E}/operators/process-sample-55.ts`, text: 'let host: unknown;\n({ process: host } = globalThis);\nexport { host };', lines: [2] },
  { path: `${E}/operators/process-sample-56.ts`, text: 'export function f({ process: host } = globalThis) { return host; }', lines: [1] },
  { path: `${E}/operators/process-sample-57.ts`, text: 'export const home = globalThis.globalThis.process.env.HOME;', lines: [1] },
  { path: `${E}/operators/process-sample-58.ts`, text: "export const host = Reflect.get(globalThis, 'process');", lines: [1] },
  { path: `${E}/operators/process-sample-59.ts`, text: "export const has = 'process' in globalThis;", lines: [1] },
  { path: `${E}/operators/process-sample-60.ts`, text: 'export function f() { const process = { id: 1 }; return process.id; }', lines: [] },
  { path: `${E}/operators/process-sample-61.ts`, text: 'try { JSON.parse(""); } catch (process) { console.log(process); }', lines: [] },
  { path: `${E}/operators/process-sample-62.ts`, text: 'export class Store { static { var process = 1; console.log(process); } }', lines: [] },
  { path: `${E}/operators/process-sample-63.ts`, text: 'export const Turn = class process { static id = process.name; };', lines: [] },
  { path: `${E}/operators/process-sample-64.ts`, text: 'export const run = function process(n: number): number { return n > 0 ? process(n - 1) : 0; };', lines: [] },
  { path: `${E}/operators/process-sample-65.ts`, text: 'export function f(n: number) { switch (n) { default: const process = n; return process; } }', lines: [] },
  { path: `${E}/operators/process-sample-66.ts`, text: 'var process = { id: 1 };\nexport const id = process.id;', lines: [] },
  { path: `${E}/operators/process-sample-67.ts`, text: 'export const fetcher = globalThis.fetch;', lines: [] },
  { path: `${E}/operators/process-sample-68.ts`, text: "export const hasWindow = typeof globalThis !== 'undefined';", lines: [] },
  { path: `${E}/operators/process-sample-69.ts`, text: 'export const { fetch } = globalThis;', lines: [] },
  { path: `${E}/operators/process-sample-70.ts`, text: 'const globalThis = { process: 1 };\nexport const id = globalThis.process;', lines: [] },
  { path: `${E}/operators/process-sample-71.ts`, text: "import type { process } from './port.ts';\nexport const home = process.env.HOME;", lines: [2] },
  { path: `${E}/operators/process-sample-72.ts`, text: "import { type process } from './port.ts';\nexport const home = process.env.HOME;", lines: [2] },
  { path: `${E}/operators/process-sample-73.ts`, text: "import { type Port, process } from './port.ts';\nexport const home: Port = process.env.HOME;", lines: [] },
  { path: `${E}/operators/process-sample-74.ts`, text: 'if (Date) { var process = { id: 1 }; }\nexport const id = process.id;', lines: [] },
  { path: `${E}/operators/process-sample-75.ts`, text: 'export const outer = globalThis.globalThis;', lines: [1] },
  { path: `${E}/operators/process-sample-76.ts`, text: 'export const fetcher = (process.exitCode, globalThis).fetch;', lines: [1] },
  { path: `${E}/operators/process-sample-77.ts`, text: 'export const { fetch } = (process.exitCode, globalThis);', lines: [1] },
  { path: `${E}/operators/process-sample-78.ts`, text: 'export const fetcher = (globalThis).fetch;', lines: [] },
  { path: `${E}/operators/process-sample-79.ts`, text: 'export const fetcher = (globalThis as typeof globalThis).fetch;', lines: [] },
  { path: `${E}/operators/process-sample-80.ts`, text: 'export const fetcher = (0, globalThis).fetch;', lines: [] },
  { path: `${E}/operators/process-sample-81.ts`, text: 'export const pick = (key: string) => globalThis[key as keyof typeof globalThis];', lines: [1] },
  { path: `${E}/operators/process-sample-82.ts`, text: 'export const flag = (o: { global: boolean }) => o.global;', lines: [] },
  { path: `${E}/operators/process-sample-83.ts`, text: 'const { ...host } = globalThis;\nexport { host };', lines: [1] },
  { path: `${E}/operators/process-sample-84.ts`, text: "const k = 'process';\nconst { [k]: host } = globalThis;\nexport { host };", lines: [2] },
  { path: `${E}/operators/process-sample-85.ts`, text: "const k = 'process';\nexport const host = globalThis[k];", lines: [2] },
  { path: `${E}/operators/process-sample-86.ts`, text: 'export const kind = typeof process;', lines: [1] },
  { path: `${E}/operators/process-sample-87.ts`, text: 'const { globalThis: g } = globalThis;\nexport const env = g.process.env;', lines: [1] },
];

const STATE_SAMPLES: readonly (SourceFile & { refused: boolean })[] = [
  { path: `${E}/operators/finish.ts`, text: "export function finish(state: { status: string }) { state.status = 'done'; }", refused: true },
  { path: `${E}/runtime/scope.ts`, text: 'export class Scope { state = { count: 0 }; step() { this.state.count += 1; } }', refused: true },
  { path: 'src/adapters/spec-files/write.ts', text: 'export function drop(snapshot: { open?: string }) { delete snapshot.open; }', refused: true },
  { path: `${E}/reducers/evolve.ts`, text: "export function evolve(state: { status: string }) { state.status = 'done'; }", refused: false },
  { path: 'src/processes/spec-flow/reducers/cards.ts', text: 'export function move(state: { column: string }) { state.column = "doing"; }', refused: false },
  { path: `${E}/operators/local.ts`, text: "export function mark(local: { status: string }) { local.status = 'done'; }", refused: false },
];

const HERITAGE_SAMPLES: readonly (SourceFile & { refused: boolean })[] = [
  { path: 'src/adapters/model-agent/turn.ts', text: "import { AgentTurn } from '../../core/process-engine/operators/index.ts';\nexport class ModelTurn extends AgentTurn {}", refused: true },
  { path: 'src/adapters/coding-agent/turn.ts', text: "import { AgentTurn } from '#engine/operators';\nexport class CodingTurn extends AgentTurn {}", refused: true },
  { path: `${E}/values/turn.ts`, text: "import { AgentTurn } from '#engine/values/../operators';\nexport class ValueTurn extends AgentTurn {}", refused: true },
  { path: `${E}/runtime/turn.ts`, text: "import { AgentTurn } from '../operators/index.ts';\nexport class HostTurn extends AgentTurn {}", refused: true },
  { path: `${E}/operators/second-opinion.ts`, text: "import { AgentTurn } from './agent-turn.ts';\nexport class SecondOpinion extends AgentTurn {}", refused: false },
  { path: 'src/adapters/model-agent/failure.ts', text: 'export class TurnFailure extends Error {}', refused: false },
];

const COMPUTED_IMPORT_SAMPLES: readonly (SourceFile & { refused: boolean })[] = [
  { path: 'src/worktrees/load.ts', text: 'export const load = (name: string) => import(name);', refused: true },
  { path: 'src/worktrees/load-template.ts', text: 'export const load = (name: string) => import(`./` + name);', refused: true },
  { path: 'src/worktrees/load-literal.ts', text: "export const load = () => import('./cards.ts');", refused: false },
  { path: 'src/worktrees/load-plain-template.ts', text: 'export const load = () => import(`./cards.ts`);', refused: false },
];

const RUNNER_SAMPLES: readonly (SourceFile & { refused: boolean })[] = [
  { path: `${E}/operators/human-requests/ask.ts`, text: 'export function ask(runner: AgentRunner) { return runner.start({}); }', refused: true },
  { path: 'src/adapters/model-agent/turns.ts', text: 'export class Turns { readonly #runner: AgentRunner; constructor(r: AgentRunner) { this.#runner = r; } go() { return this.#runner.start({}); } }', refused: true },
  { path: `${E}/operators/agent-turn/agent-turn.ts`, text: 'export function turn(runner: AgentRunner) { return runner.start({}); }', refused: false },
  { path: `${E}/operators/human-requests/scope.ts`, text: 'export function open(scope: ResourceScope) { return scope.start(); }', refused: false },
];

function pluginSampleTree(): string {
  const root = mkdtempSync(join(tmpdir(), 'code-patterns-'));
  const plugins = PLUGIN_CHECKS.map((plugin) => installPath(plugin.plugin));
  writeFileSync(join(root, 'biome.json'), JSON.stringify({ files: { includes: ['samples/**/*.ts'] }, linter: { enabled: true }, plugins }));
  PLUGIN_SAMPLES.forEach((sample, index) => {
    const path = join(root, 'samples', `sample-${index}.ts`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${sample.text}\n`);
  });
  return root;
}

function pluginHits(root: string): Map<string, number[]> {
  const run = spawnSync(BIOME, ['lint', '--reporter=github', '--max-diagnostics=none', 'samples'], { cwd: root, encoding: 'utf8' });
  const hits = new Map<string, number[]>();
  for (const line of run.stdout.split('\n')) {
    const match = PLUGIN_LINE.exec(line);
    if (match?.[1] !== undefined) hits.set(basename(match[1]), [...(hits.get(basename(match[1])) ?? []), Number(match[2])]);
  }
  return hits;
}

describe('code patterns', () => {
  let hits = new Map<string, number[]>();

  beforeAll(() => {
    hits = pluginHits(pluginSampleTree());
  });

  it.each(PLUGIN_SAMPLES.map((sample, index) => [`check ${sample.check} ${sample.refused ? 'refuses' : 'passes'} ${sample.text}`, sample, index] as const))('%s', (_name, sample, index) => {
    const checks = hits.get(`sample-${index}.ts`) ?? [];

    expect(checks.includes(sample.check)).toBe(sample.refused);
  });

  it.each(PROCESS_SAMPLES.map((sample) => [`check 7 ${sample.lines.length > 0 ? 'refuses' : 'passes'} ${sample.path}`, sample] as const))('%s', (_name, sample) => {
    const found = globalProcessUses([sample], []);

    expect(found.map((line) => Number(REPORTED_LINE.exec(line)?.[1]))).toEqual(sample.lines);
  });

  it.each([
    ...STATE_SAMPLES.map((sample) => ['check 13', sample, stateWrites] as const),
    ...HERITAGE_SAMPLES.map((sample) => ['check 14', sample, foreignHeritage] as const),
    ...COMPUTED_IMPORT_SAMPLES.map((sample) => ['check 16', sample, computedImports] as const),
    ...RUNNER_SAMPLES.map((sample) => ['check 19', sample, runnerStarts] as const),
  ].map(([check, sample, holds]) => [`${check} ${sample.refused ? 'refuses' : 'passes'} ${sample.path}`, sample, holds] as const))('%s', (_name, sample, holds) => {
    const found = holds([sample], []);

    expect(found.length > 0).toBe(sample.refused);
  });

  it.each([
    ['check 7', PORT_ONLY_SCOPE, globalProcessUses],
    ['check 13', STATE_WRITE_SCOPE, stateWrites],
    ['check 14', HERITAGE_SCOPE, foreignHeritage],
    ['check 16', COMPUTED_IMPORT_SCOPE, computedImports],
    ['check 19', RUNNER_CALL_SCOPE, runnerStarts],
  ] as const)('%s finds nothing in the repository', (_check, places, holds) => {
    const files = sourceFiles(INSTALL_ROOT, places);

    const found = holds(files, placeExclusions());

    expect(found).toEqual([]);
  });

  it('check 17 finds every tool path of the repository', () => {
    const missing = missingToolPaths(INSTALL_ROOT);

    expect(missing).toEqual([]);
  });

  it('check 17 names a missing script file, an empty knip entry, a missing hook path and an unchecked script', () => {
    const root = mkdtempSync(join(tmpdir(), 'tool-paths-'));
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    };
    for (const path of ['src/cli.ts', 'src/mastra/index.ts', ...PLUGIN_CHECKS.map((plugin) => plugin.plugin)]) write(path, '');
    write('package.json', JSON.stringify({ scripts: { schema: 'node src/gone.ts' } }));
    write('knip.json', JSON.stringify({ entry: ['src/nothing/*.ts'] }));
    write('tsconfig.json', JSON.stringify({ include: ['src'] }));
    write('biome.json', JSON.stringify({ files: { includes: ['src/**/*.ts'] } }));
    write('docs/specs/README.md', 'The schema is `src/also-gone.ts`.\n');
    write('scripts/tool.ts', 'export {};\n');

    const missing = missingToolPaths(root);

    expect(missing).toEqual([
      'src/gone.ts, named by the script schema, is missing',
      'src/also-gone.ts, named by docs/specs/README.md, is missing',
      'src/nothing/*.ts, an entry of knip.json, matches no file',
      'scripts/tool.ts is outside the include of tsconfig.json',
      'scripts/tool.ts is outside the files.includes of biome.json',
    ]);
  });

  it('plugin scopes match the map', () => {
    const biome = JSON.parse(readFileSync(installPath('biome.json'), 'utf8')) as { plugins: unknown };

    const expected = PLUGIN_CHECKS.map((plugin) => pluginEntry(plugin, placeExclusions()));

    expect(biome.plugins).toEqual(expected);
  });
});
