import { describe, expect, it } from 'vitest';
import { FixedLine } from '#bridges/terminal-view';
import { allowListOf } from '#bridges/workflow-host';
import { type OpenPrompt, type OwnRoute, type ProcessExecutions, SUBJECT_PARAM } from '#engine/api';
import { toolHelp } from '#lib/command-help';
import { SecretRedactor } from '#lib/secret-redaction';
import { specFlow } from '#processes/spec-flow/dsl';
import { RUNS_PATH, runRouteTable, WORKFLOW_PATH } from '../start-up/index.ts';
import { type CliCommand, type CliDeps, COMMAND_GROUPS, EXIT, TOOL_NAME } from './cli-command.ts';
import { loadedCommand, loadedCommands } from './command-loaders.ts';
import { COMMAND_TABLE } from './command-table.ts';

const KEY = 'ZZ-1';
const PANEL_WIDTH = 12;
const HELP_SCREEN = { width: 100, colour: false };

function unused(): never {
  throw new Error('the plan scenario calls no other part');
}

const OPEN: readonly OpenPrompt[] = [
  { id: 'p-1', subject: KEY, agentKey: 'analyst', kind: 'words' },
  { id: 'p-2', subject: KEY, agentKey: 'architect', kind: 'question', questions: [] },
];

const executions: ProcessExecutions = {
  count: () => 1,
  prompts: (key) => (key === KEY ? [...OPEN] : []),
  answer: unused,
  tell: unused,
  interrupt: unused,
  switchMode: unused,
  follow: unused,
};

function planView(key: string, prompts: readonly OpenPrompt[]): string[] {
  return [`${key}: ${prompts.length} open requests`, ...prompts.map((prompt) => `  ${prompt.id} ${prompt.kind}`)];
}

function planPanel(lines: readonly string[], width: number): string[] {
  return lines.flatMap((line) => new FixedLine(line).render(width));
}

function planCommand(source: ProcessExecutions): CliCommand {
  return {
    spec: {
      name: 'plan',
      group: 'Inspect',
      headline: 'Show the open requests of one execution.',
      description: 'Prints one line per open request of the execution that the key names.',
      arguments: [{ name: 'KEY', description: 'The key of the execution.', required: true }],
      examples: [{ command: `${TOOL_NAME} plan ${KEY}`, description: 'Show the open requests of ZZ-1.' }],
    },
    run: async ([key = ''], deps) => {
      for (const line of planView(key, source.prompts(key))) deps.print(line);
      return EXIT.done;
    },
  };
}

const withPlan = { ...COMMAND_TABLE, plan: async () => ({ command: planCommand(executions) }) };

const planRoute: OwnRoute = {
  kind: 'own',
  method: 'GET',
  path: `${RUNS_PATH}/:${SUBJECT_PARAM}/plan`,
  open: false,
  reply: async (request) => {
    const key = request.param(SUBJECT_PARAM) ?? '';
    return { kind: 'json', status: 200, body: planView(key, executions.prompts(key)) };
  },
};

function printingDeps(out: string[]): CliDeps {
  return {
    store: unused,
    claims: unused,
    flow: { record: unused, actorServer: unused, newSpec: unused, board: unused, specKnown: unused, projectHook: async () => undefined, boardInitMissing: async () => ({ lines: [], refusal: undefined }) },
    runSpec: unused,
    runProcess: unused,
    ownerTerminal: async () => {
      throw new Error('no owner terminal here');
    },
    serveSession: unused,
    installMachine: unused,
    env: {},
    cwd: '',
    print: (line) => out.push(line),
    warn: unused,
    redactor: new SecretRedactor(),
  };
}

describe('E3 scenario', () => {
  it('a plan command defined here and added as one row of a copy of the command table prints its view of the executions', async () => {
    const out: string[] = [];
    const plan = await loadedCommand(withPlan, 'plan');

    const code = await plan?.run([KEY], printingDeps(out));

    expect({ code, out }).toEqual({ code: EXIT.done, out: ['ZZ-1: 2 open requests', '  p-1 words', '  p-2 question'] });
  });

  it('the help of the table copy lists the plan command', async () => {
    const commands = await loadedCommands(withPlan);

    const help = toolHelp({ name: TOOL_NAME, headline: 'Runs specs.', groups: COMMAND_GROUPS }, commands.map((command) => command.spec), HELP_SCREEN);

    expect(help).toContain('│ plan ');
  });

  it('the plan panel renders its fixed text into a fixed width', () => {
    const lines = planView(KEY, OPEN);

    const shown = planPanel(lines, PANEL_WIDTH);

    expect(shown).toEqual(['ZZ-1: 2 open', 'requests', '  p-1 words', '  p-2', 'question']);
  });

  it('one route row defined here and added to the route table opens its path on the allow list', () => {
    const table = runRouteTable({ executions, rows: async () => [], redactor: new SecretRedactor(), holdsSecret: () => false, followLines: async () => {} });
    const path = `${RUNS_PATH}/${KEY}/plan`;

    const before = allowListOf(table, specFlow.subjectForm, WORKFLOW_PATH)('GET', path);
    const after = allowListOf([...table, planRoute], specFlow.subjectForm, WORKFLOW_PATH)('GET', path);

    expect([before.kind, after.kind]).toEqual(['refused', 'pass']);
  });
});
