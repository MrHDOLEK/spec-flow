import { describe, expect, it } from 'vitest';
import { filledHookText, hookQuestions, projectHookText, type ToolingFacts } from '#processes/spec-flow/values';
import { ScriptedTerminal } from '../../run-continuity/actor-script.fixture.ts';
import { ownerHookAnswers } from './project-hook-round.ts';

const FACTS: ToolingFacts = {
  justRecipes: ['default', 'test', 'lint'],
  makeTargets: [],
  npmScripts: {},
  pythonTools: ['ruff', 'pytest'],
  uvLocked: true,
  commitHooks: [],
  workflows: ['.github/workflows/ci.yml'],
  guardrails: ['CLAUDE.md'],
  folders: { plans: false, decisions: false },
};

describe('hook round', () => {
  it('hook round: accepts the proposals, changes one line, types the line with no proposal, and fills the hook', async () => {
    const hook = projectHookText('python-boilerplate', 'Manager', FACTS.folders, FACTS.guardrails);
    const round = { path: 'docs/specs/README.md', questions: hookQuestions(hook, FACTS), fill: async () => '' };
    const terminal = new ScriptedTerminal([
      { key: 'change', words: '' },
      { key: '4', words: '' },
      { key: 'other', words: 'this Mac' },
      { key: 'accept', words: '' },
      { key: 'other', words: 'the hooks of the machine' },
    ]);

    const answers = await ownerHookAnswers(round, terminal, new AbortController().signal);

    expect(filledHookText(hook, answers ?? {})).toContain(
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

  it('hook round: stop writes nothing', async () => {
    const hook = projectHookText('python-boilerplate', 'Manager', FACTS.folders, FACTS.guardrails);
    const round = { path: 'docs/specs/README.md', questions: hookQuestions(hook, FACTS), fill: async () => '' };

    const answers = await ownerHookAnswers(round, new ScriptedTerminal([{ key: 'stop', words: '' }]), new AbortController().signal);

    expect(answers).toBeUndefined();
  });
});
