import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { cruise, type ICruiseResult, type IViolation } from 'dependency-cruiser';
import { beforeAll, describe, expect, it } from 'vitest';
import { INSTALL_ROOT, installPath } from '#lib/install-root';
import { LEGACY_UNITS, type LegacyUnit } from './boundary-map.ts';
import { cruiserOptions, cruiserRuleSet, legacyRuleName } from './cruiser-rules.ts';
import { isFilePlace } from './place-paths.ts';

type Edge = { readonly to: string; readonly kind?: 'type' | 'dynamic' };
type Sample = { readonly name: string; readonly refusedBy?: string; readonly files: Readonly<Record<string, readonly Edge[]>>; readonly violator?: string };

const OWN_EXCLUSION = { place: 'src/machine-setup', checks: [2 as const], endsInSlice: 'never', reason: 'a sample of a whole excluded place' };
const FOLDER_CYCLE_EXCLUSION = { place: 'src/lib/markdown-sections', checks: [8 as const], endsInSlice: 'never', reason: 'a sample of a place out of check 8' };
const OTHER_CHECKS_EXCLUSION = { place: 'src/lib/version-order', checks: [2 as const, 9 as const], endsInSlice: 'never', reason: 'a sample of a place out of checks other than 8' };
const SAMPLE_EXCLUSIONS = [OWN_EXCLUSION, FOLDER_CYCLE_EXCLUSION, OTHER_CHECKS_EXCLUSION];
const NPM = 'npm:';
const CORE = 'node:';
const SUBPATH = '#';

function targetFile(path: string): string {
  return isFilePlace(path) ? path : `${path}/sample-target.ts`;
}

function slugOf(path: string): string {
  return path.replace(/[^a-z0-9]+/g, '-');
}

function legacyTargets(unit: LegacyUnit): string[] {
  const lower = LEGACY_UNITS.filter((other) => unit.layer !== undefined && other.layer !== undefined && other.layer < unit.layer).map((other) => other.path);
  return [...lower, ...(unit.mayNotImport ?? [])];
}

function legacySamples(): Sample[] {
  return LEGACY_UNITS.filter((unit) => unit.path !== OWN_EXCLUSION.place && legacyTargets(unit).length > 0).map((unit) => {
    const files: Record<string, Edge[]> = {};
    for (const target of legacyTargets(unit)) {
      const from = isFilePlace(unit.path) ? unit.path : `${unit.path}/sample-to-${slugOf(target)}.ts`;
      files[from] = [...(files[from] ?? []), { to: targetFile(target) }];
    }
    return { name: `legacy ${unit.path}`, refusedBy: legacyRuleName(unit.path), files };
  });
}

function folderCycle(one: string, other: string): Record<string, Edge[]> {
  const oneFile = `${one}/to-${slugOf(other)}.ts`;
  const otherFile = `${other}/to-${slugOf(one)}.ts`;
  return { [oneFile]: [{ to: otherFile, kind: 'type' }], [otherFile]: [{ to: oneFile, kind: 'type' }] };
}

const E = 'src/core/process-engine';
const P = 'src/processes';

const HAND_SAMPLES: readonly Sample[] = [
  { name: 'a file in no place', refusedBy: 'check-1-unmapped-file', files: { 'src/not-a-place/loose.ts': [] }, violator: 'src/not-a-place/loose.ts' },
  { name: 'a file of bin', files: { 'bin/loose.ts': [] } },
  { name: 'a library imports the engine', refusedBy: 'check-2-library-imports-a-package', files: { 'src/lib/clock/to-engine.ts': [{ to: `${E}/values/index.ts` }] } },
  { name: 'the engine imports an adapter', refusedBy: 'check-2-engine-imports-outward', files: { [`${E}/io/to-adapter.ts`]: [{ to: 'src/adapters/coding-agent/index.ts' }] } },
  { name: 'the engine imports a folder of today', refusedBy: 'check-2-engine-imports-outward', files: { [`${E}/values/to-today.ts`]: [{ to: 'src/worktrees/sample-target.ts' }] } },
  { name: 'a library imports a folder of today', refusedBy: 'check-2-library-imports-a-package', files: { 'src/lib/clock/to-today.ts': [{ to: 'src/worktrees/sample-target.ts' }] } },
  { name: 'a process imports a folder of today', refusedBy: 'check-2-process-imports-outward', files: { [`${P}/spec-flow/values/to-today.ts`]: [{ to: 'src/worktrees/sample-target.ts' }] } },
  { name: 'upkeep imports a folder of today', refusedBy: 'check-2-upkeep-imports', files: { 'src/machine-upkeep/machine-install/to-today.ts': [{ to: 'src/worktrees/sample-target.ts' }] } },
  { name: 'an adapter imports a folder of today', refusedBy: 'check-2-adapter-imports', files: { 'src/adapters/spec-files/to-today.ts': [{ to: 'src/worktrees/sample-target.ts' }] } },
  { name: 'a bridge imports a folder of today', refusedBy: 'check-2-bridge-imports', files: { 'src/bridges/terminal-view/to-today.ts': [{ to: 'src/worktrees/sample-target.ts' }] } },
  { name: 'a command imports a folder of today', refusedBy: 'check-2-command-line-imports', files: { 'src/command-line/commands/to-today.ts': [{ to: 'src/worktrees/sample-target.ts' }] } },
  { name: 'a process imports another process', refusedBy: 'check-2-process-imports-a-process', files: { [`${P}/research/values/to-spec-flow.ts`]: [{ to: `${P}/spec-flow/values/index.ts` }] } },
  { name: 'an adapter imports the engine dsl', refusedBy: 'check-2-adapter-imports', files: { 'src/adapters/spec-files/to-dsl.ts': [{ to: `${E}/dsl/index.ts` }] } },
  { name: 'an adapter imports the values of its process', files: { 'src/adapters/spec-files/to-values.ts': [{ to: `${P}/spec-flow/values/index.ts` }] } },
  { name: 'a command imports an adapter statically', refusedBy: 'check-2-command-line-static-adapter', files: { 'src/command-line/commands/to-adapter.ts': [{ to: 'src/adapters/note-lint/index.ts' }] } },
  { name: 'a command loads an adapter', refusedBy: 'check-2-adapter-loader', files: { 'src/command-line/commands/loads-adapter.ts': [{ to: 'src/adapters/note-lint/index.ts', kind: 'dynamic' }] } },
  { name: 'the start-up loads an adapter', files: { 'src/command-line/start-up/loads-adapter.ts': [{ to: 'src/adapters/note-lint/index.ts', kind: 'dynamic' }] } },
  { name: 'a command takes a runtime value', refusedBy: 'check-2-command-line-runtime-values', files: { 'src/command-line/views/runtime-value.ts': [{ to: `${E}/runtime/index.ts` }] } },
  { name: 'a command takes a runtime type', files: { 'src/command-line/views/runtime-type.ts': [{ to: `${E}/runtime/index.ts`, kind: 'type' }] } },
  { name: 'upkeep imports the engine operators', refusedBy: 'check-2-upkeep-imports', files: { 'src/machine-upkeep/machine-install/to-operators.ts': [{ to: `${E}/operators/index.ts` }] } },
  { name: 'upkeep imports the engine io', files: { 'src/machine-upkeep/machine-install/to-io.ts': [{ to: `${E}/io/index.ts` }] } },
  { name: 'an excluded place breaks its pair', files: { 'src/machine-setup/excluded.ts': [{ to: 'src/cli.ts' }] } },
  { name: 'engine values import engine rules', refusedBy: 'check-3-engine-values-imports-above', files: { [`${E}/values/to-rules.ts`]: [{ to: `${E}/rules/sample-target.ts` }] } },
  { name: 'engine rules import engine values', files: { [`${E}/rules/to-values.ts`]: [{ to: `${E}/values/sample-target.ts` }] } },
  { name: 'process values import engine rules', refusedBy: 'check-3-process-values-imports-above', files: { [`${P}/spec-flow/values/to-rules.ts`]: [{ to: `${E}/rules/index.ts` }] } },
  { name: 'adapter values import engine rules', refusedBy: 'check-3-adapter-values-imports-above', files: { 'src/adapters/spec-files/values/to-rules.ts': [{ to: `${E}/rules/index.ts` }] } },
  { name: 'an adapter layer imports a higher layer of its own adapter', refusedBy: 'check-3-adapter-values-imports-above', files: { 'src/adapters/spec-files/values/to-own-io.ts': [{ to: 'src/adapters/spec-files/io/sample-target.ts' }] } },
  { name: 'an adapter layer imports a lower layer of its own adapter', files: { 'src/adapters/spec-files/io/to-own-values.ts': [{ to: 'src/adapters/spec-files/values/sample-target.ts' }] } },
  { name: 'an adapter layer imports a higher layer of a declared adapter', files: { 'src/adapters/notes-folder/values/to-lock-io.ts': [{ to: 'src/adapters/note-write-lock/io/index.ts' }] } },
  { name: 'engine values take a port library', refusedBy: 'check-3-values-library-permits', files: { [`${E}/values/to-clock.ts`]: [{ to: 'src/lib/clock/index.ts' }] } },
  { name: 'engine values take a port library type', files: { [`${E}/values/clock-type.ts`]: [{ to: 'src/lib/clock/index.ts', kind: 'type' }] } },
  { name: 'engine io takes a port library', files: { [`${E}/io/to-clock.ts`]: [{ to: 'src/lib/clock/index.ts' }] } },
  { name: 'a folder of today imports a library inside', refusedBy: 'check-4-outside-import-through-index', files: { 'src/worktrees/to-clock-inside.ts': [{ to: 'src/lib/clock/clock.ts' }] } },
  { name: 'a folder of today imports a library index', files: { 'src/worktrees/to-clock-index.ts': [{ to: 'src/lib/clock/index.ts' }] } },
  { name: 'a library imports a declared library inside', refusedBy: 'check-4-package-import-through-index', files: { 'src/lib/folder-lock/to-clock-inside.ts': [{ to: 'src/lib/clock/clock.ts' }] } },
  { name: 'an adapter imports an upkeep port', files: { 'src/adapters/agent-accounts/to-upkeep-port.ts': [{ to: 'src/machine-upkeep/agent-accounts/agent-accounts.port.ts' }] } },
  { name: 'an adapter imports an upkeep file inside', refusedBy: 'check-4-adapter-import-through-index', files: { 'src/adapters/agent-accounts/to-upkeep-inside.ts': [{ to: 'src/machine-upkeep/agent-accounts/account-files.ts' }] } },
  { name: 'an adapter imports a port deeper in an upkeep service', refusedBy: 'check-4-adapter-import-through-index', files: { 'src/adapters/agent-accounts/to-upkeep-deep-port.ts': [{ to: 'src/machine-upkeep/agent-accounts/inner/deep.port.ts' }] } },
  { name: 'the command line imports an upkeep port', refusedBy: 'check-4-package-import-through-index', files: { 'src/command-line/commands/to-upkeep-port.ts': [{ to: 'src/machine-upkeep/agent-accounts/agent-accounts.port.ts' }] } },
  { name: 'a folder of today imports an upkeep port', refusedBy: 'check-4-outside-import-through-index', files: { 'src/worktrees/to-upkeep-port.ts': [{ to: 'src/machine-upkeep/agent-accounts/agent-accounts.port.ts' }] } },
  { name: 'the engine names an adapter by a # name with ..', refusedBy: 'check-4-unresolved-import', files: { [`${E}/values/to-adapter-by-dots.ts`]: [{ to: '#engine/../../adapters/coding-agent', kind: 'type' }] } },
  { name: 'an adapter names the engine values by a # name', files: { 'src/adapters/spec-files/to-values-by-name.ts': [{ to: '#engine/values' }] } },
  { name: 'a test imports a stand-in inside the engine', files: { 'src/run-continuity/stand-in.test.ts': [{ to: `${E}/io/documents.fixture.ts` }] } },
  { name: 'engine values use zod', files: { [`${E}/values/zod.ts`]: [{ to: `${NPM}zod` }] } },
  { name: 'a library uses zod', refusedBy: 'check-5-npm-off-row', files: { 'src/lib/clock/zod.ts': [{ to: `${NPM}zod` }] } },
  { name: 'a library uses an npm subpath', refusedBy: 'check-5-npm-off-row', files: { 'src/lib/clock/observability.ts': [{ to: `${NPM}@mastra/core/observability` }] }, violator: 'src/lib/clock/observability.ts' },
  { name: 'a production file uses vitest', refusedBy: 'check-5-test-runner-in-production', files: { 'src/worktrees/vitest-in-production.ts': [{ to: `${NPM}vitest` }] } },
  { name: 'a test uses vitest', files: { 'src/worktrees/vitest.test.ts': [{ to: `${NPM}vitest` }] } },
  { name: 'the engine reads files', refusedBy: 'check-6-node-module-in-engine-or-process', files: { [`${E}/operators/files.ts`]: [{ to: `${CORE}fs` }] } },
  { name: 'a process spawns a program', refusedBy: 'check-6-node-module-in-engine-or-process', files: { [`${P}/spec-flow/io/spawn.ts`]: [{ to: `${CORE}child_process` }] } },
  { name: 'the engine joins paths', files: { [`${E}/operators/paths.ts`]: [{ to: `${CORE}path` }] } },
  { name: 'two files import each other', refusedBy: 'check-8-file-cycle', files: { 'src/worktrees/cycle-a.ts': [{ to: 'src/worktrees/cycle-b.ts' }], 'src/worktrees/cycle-b.ts': [{ to: 'src/worktrees/cycle-a.ts' }] }, violator: 'src/worktrees/cycle-a.ts' },
  { name: 'two files import each other as types', files: { 'src/lib/error-text/type-a.ts': [{ to: 'src/lib/error-text/type-b.ts', kind: 'type' }], 'src/lib/error-text/type-b.ts': [{ to: 'src/lib/error-text/type-a.ts', kind: 'type' }] } },
  {
    name: 'two folders of an adapter import each other as types',
    refusedBy: 'check-8-folder-cycle',
    files: { 'src/adapters/coding-agent/one/a.ts': [{ to: 'src/adapters/coding-agent/two/b.ts', kind: 'type' }], 'src/adapters/coding-agent/two/b.ts': [{ to: 'src/adapters/coding-agent/one/a.ts', kind: 'type' }] },
    violator: 'src/adapters/coding-agent/one',
  },
  { name: 'a place in a folder cycle with no exclusion', refusedBy: 'check-8-folder-cycle', files: folderCycle('src/lib/shell-words', 'src/lib/regex-literal'), violator: 'src/lib/shell-words' },
  { name: 'a place out of check 8 in a folder cycle', files: folderCycle(FOLDER_CYCLE_EXCLUSION.place, 'src/lib/similar-names'), violator: FOLDER_CYCLE_EXCLUSION.place },
  { name: 'the other end of a folder cycle with a place out of check 8', refusedBy: 'check-8-folder-cycle', files: folderCycle('src/lib/write-sequence', FOLDER_CYCLE_EXCLUSION.place), violator: 'src/lib/write-sequence' },
  { name: 'a place out of other checks in a folder cycle', refusedBy: 'check-8-folder-cycle', files: folderCycle(OTHER_CHECKS_EXCLUSION.place, 'src/lib/secret-redaction'), violator: OTHER_CHECKS_EXCLUSION.place },
  { name: 'a library imports a declared library', files: { 'src/lib/folder-lock/to-clock.ts': [{ to: 'src/lib/clock/index.ts' }] } },
  { name: 'a library with edges imports an undeclared library', refusedBy: 'check-9-lib-folder-lock-edge', files: { 'src/lib/folder-lock/to-pipeline.ts': [{ to: 'src/lib/pipeline/index.ts' }] } },
  { name: 'a library imports an undeclared library', refusedBy: 'check-9-library-edge', files: { 'src/lib/pipeline/to-clock.ts': [{ to: 'src/lib/clock/index.ts' }] } },
  { name: 'the notes folder takes the note lock', files: { 'src/adapters/notes-folder/to-lock.ts': [{ to: 'src/adapters/note-write-lock/index.ts' }] } },
  { name: 'an adapter imports an undeclared adapter', refusedBy: 'check-9-adapter-edge', files: { 'src/adapters/spec-files/to-notes-folder.ts': [{ to: 'src/adapters/notes-folder/index.ts' }] } },
  { name: 'the workflow host imports the trace export', files: { 'src/bridges/workflow-host/to-trace.ts': [{ to: 'src/bridges/trace-export/index.ts' }] } },
  { name: 'a bridge imports an undeclared bridge', refusedBy: 'check-9-bridge-edge', files: { 'src/bridges/terminal-view/to-trace.ts': [{ to: 'src/bridges/trace-export/index.ts' }] } },
  { name: 'a test imports the command line', refusedBy: 'check-10-command-line-importer', files: { 'src/extension-scenarios/start-up.test.ts': [{ to: 'src/command-line/start-up/index.ts' }] } },
  { name: 'a whole-run test imports the commands', refusedBy: 'check-10-whole-run-importer', files: { 'src/run-continuity/commands.test.ts': [{ to: 'src/command-line/commands/index.ts' }] } },
  { name: 'a whole-run test imports the start-up', files: { 'src/run-continuity/start-up.test.ts': [{ to: 'src/command-line/start-up/index.ts' }] } },
  { name: 'the entry file imports the start-up', files: { 'src/cli.ts': [{ to: 'src/command-line/start-up/index.ts' }] } },
];

const SAMPLES: readonly Sample[] = [...legacySamples(), ...HAND_SAMPLES];

function specifierOf(from: string, to: string): string {
  if (to.startsWith(SUBPATH)) return to;
  const path = relative(dirname(from), to);
  return path.startsWith('.') ? path : `./${path}`;
}

function importLine(from: string, edge: Edge, index: number): string {
  if (edge.to.startsWith(NPM)) return `import '${edge.to.slice(NPM.length)}';`;
  if (edge.to.startsWith(CORE)) return `import '${edge.to}';`;
  const specifier = specifierOf(from, edge.to);
  if (edge.kind === 'type') return `import type { Sample as Sample${index} } from '${specifier}';\nexport type Used${index} = Sample${index};`;
  if (edge.kind === 'dynamic') return `export const load${index} = () => import('${specifier}');`;
  return `import { sample as sample${index} } from '${specifier}';\nexport const used${index} = sample${index};`;
}

function sampleTree(root: string): void {
  const files = new Map<string, Edge[]>();
  for (const sample of SAMPLES) {
    for (const [from, edges] of Object.entries(sample.files)) {
      files.set(from, [...(files.get(from) ?? []), ...edges]);
      for (const edge of edges) if (!edge.to.includes(':') && !edge.to.startsWith(SUBPATH) && !files.has(edge.to)) files.set(edge.to, []);
    }
  }
  const { imports } = JSON.parse(readFileSync(installPath('package.json'), 'utf8')) as { imports: Record<string, string> };
  writeFileSync(join(root, 'package.json'), JSON.stringify({ imports }));
  for (const [path, edges] of files) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), ['export const sample = 1;', 'export type Sample = number;', ...edges.map((edge, index) => importLine(path, edge, index))].join('\n'));
  }
}

type Spot = { readonly from: string; readonly to?: string };

function spotsOf(sample: Sample): Spot[] {
  if (sample.violator !== undefined) return [{ from: sample.violator }];
  return Object.entries(sample.files).flatMap(([from, edges]) => edges.map((edge) => ({ from, to: edge.to.replace(NPM, '').replace(CORE, '') })));
}

function rulesAt(spot: Spot, violations: readonly IViolation[]): string[] {
  return violations.filter((violation) => violation.from === spot.from && (spot.to === undefined || violation.to.includes(spot.to))).map((violation) => violation.rule.name);
}

describe('boundary samples', () => {
  let violations: IViolation[] = [];

  beforeAll(async () => {
    const root = mkdtempSync(join(tmpdir(), 'boundary-samples-'));
    sampleTree(root);
    const ruleSet = cruiserRuleSet(SAMPLE_EXCLUSIONS);
    const { output } = await cruise(['src', 'bin'], { ...cruiserOptions(), baseDir: root, validate: true, ruleSet }, { modules: [join(INSTALL_ROOT, 'node_modules')] });
    violations = (output as ICruiseResult).summary.violations;
  });

  it.each(SAMPLES.filter((sample) => sample.refusedBy !== undefined).map((sample) => [sample.name, sample] as const))('refuses %s', (_name, sample) => {
    const unrefused = spotsOf(sample).filter((spot) => !rulesAt(spot, violations).includes(sample.refusedBy ?? ''));

    expect(unrefused).toEqual([]);
  });

  it.each(SAMPLES.filter((sample) => sample.refusedBy === undefined).map((sample) => [sample.name, sample] as const))('passes %s', (_name, sample) => {
    const found = spotsOf(sample).flatMap((spot) => rulesAt(spot, violations).map((rule) => `${rule}: ${spot.from} → ${spot.to ?? ''}`));

    expect(found).toEqual([]);
  });
});
