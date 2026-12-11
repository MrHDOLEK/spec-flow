import { describe, expect, it } from 'vitest';
import { filledHookText, HOOK_ROUND_OPTIONS, hookQuestions, hookWordsUnusedText, projectHookText, type ToolingFacts } from '#processes/spec-flow/values';
import { ScriptedTerminal } from '../../run-continuity/actor-script.fixture.ts';
import { ownerHookAnswers } from './project-hook-round.ts';

const FACTS: ToolingFacts = {
  justRecipes: ['default', 'test', 'lint'],
  makeTargets: [],
  npmScripts: {},
  pythonTools: ['ruff', 'pytest'],
  pythonManager: 'uv',
  commitHooks: [],
  workflows: ['.github/workflows/ci.yml'],
  guardrails: ['CLAUDE.md'],
  folders: { plans: false, decisions: false },
};

const HOOK = projectHookText('python-boilerplate', 'Manager', FACTS.folders, FACTS.guardrails);

class PrintingTerminal extends ScriptedTerminal {
  readonly printed: string[] = [];

  print(line: string): void {
    this.printed.push(line);
  }
}

function hookRound() {
  return { path: 'docs/specs/README.md', questions: hookQuestions(HOOK, FACTS), fill: async () => ({ line: '', refusal: undefined }) };
}

describe('hook round', () => {
  it('hook round: accepts the proposals, changes one line, types the line with no proposal, and fills the hook', async () => {
    const terminal = new ScriptedTerminal([
      { key: 'change', words: '' },
      { key: '4', words: '' },
      { key: 'other', words: 'this Mac' },
      { key: 'accept', words: '' },
      { key: 'other', words: 'the hooks of the machine' },
    ]);

    const answers = await ownerHookAnswers(hookRound(), terminal, new AbortController().signal);

    expect(filledHookText(HOOK, answers ?? {})).toContain(
      [
        '- **Plans:** none',
        '- **Decision record:** none',
        '- **Guardrails:** `CLAUDE.md`',
        "- **Verification:** `just test`. One test: `uv run pytest -k '<name>'`",
        '- **Gate places:** this Mac',
        '- **Commit:** the hooks of the machine',
        '- **Contract regeneration:** none',
      ].join('\n'),
    );
  });

  it('hook round: own drops the proposals and takes a typed line for each asked line', async () => {
    const typed = ['`docs/plans/`', '`docs/ADR/`', '`make check`', 'this Mac', 'lefthook', '`make gen`'];
    const terminal = new ScriptedTerminal([{ key: 'own', words: '' }, ...typed.map((words) => ({ key: 'other', words })), { key: 'accept', words: '' }]);

    const answers = await ownerHookAnswers(hookRound(), terminal, new AbortController().signal);

    expect(answers).toEqual({ Plans: typed[0], 'Decision record': typed[1], Verification: typed[2], 'Gate places': typed[3], Commit: typed[4], 'Contract regeneration': typed[5] });
  });

  it('hook round: words typed after a line to change become that line, and words the round cannot use are named to the owner', async () => {
    const round = hookRound();
    const terminal = new PrintingTerminal([
      { key: 'other', words: 'use make test' },
      { key: 'change', words: HOOK_ROUND_OPTIONS.change.label },
      { key: '1', words: 'Plans: none' },
      { key: 'other', words: '`docs/plans/`' },
      { key: 'change', words: '' },
      { key: '3', words: '`make test`' },
      { key: 'accept', words: 'and go' },
      { key: 'other', words: 'this Mac' },
      { key: 'other', words: 'lefthook' },
    ]);

    const answers = await ownerHookAnswers(round, terminal, new AbortController().signal);

    expect({ plans: answers?.Plans, verification: answers?.Verification, printed: terminal.printed }).toEqual({
      plans: '`docs/plans/`',
      verification: '`make test`',
      printed: [hookWordsUnusedText('use make test'), hookWordsUnusedText('and go')],
    });
  });

  it('hook round: a plain Enter on a line whose label holds a double space keeps that line, as the channel sends the label folded', async () => {
    const round = { ...hookRound(), questions: hookRound().questions.map((question) => (question.label === 'Verification' ? { ...question, proposal: '`npm run a  b`' } : question)) };
    const terminal = new ScriptedTerminal([
      { key: 'change', words: '' },
      { key: '3', words: 'Verification: `npm run a b`' },
      { key: 'other', words: '`npm run c`' },
      { key: 'accept', words: '' },
      { key: 'other', words: 'this Mac' },
      { key: 'other', words: 'lefthook' },
    ]);

    const answers = await ownerHookAnswers(round, terminal, new AbortController().signal);

    expect(answers?.Verification).toBe('`npm run c`');
  });

  it('hook round: stop writes nothing', async () => {
    const answers = await ownerHookAnswers(hookRound(), new ScriptedTerminal([{ key: 'stop', words: '' }]), new AbortController().signal);

    expect(answers).toBeUndefined();
  });
});
