import { describe, expect, it } from 'vitest';
import { filledHookText, hookLineText, hookPlaceholders, hookQuestions, projectHookText, type ToolingFacts } from './project-hook-texts.ts';

const NO_FACTS: ToolingFacts = {
  justRecipes: [],
  makeTargets: [],
  npmScripts: {},
  pythonTools: [],
  pythonManager: undefined,
  commitHooks: [],
  workflows: [],
  guardrails: [],
  folders: { plans: false, decisions: false },
};

const HOOK = projectHookText('python-boilerplate', 'Manager', NO_FACTS.folders, []);
const COMMIT_ASKS = '- **Commit:** <ask the owner: where the hooks and the message rule are>';

function proposalOf(facts: Partial<ToolingFacts>, label: string): string | undefined {
  return hookQuestions(HOOK, { ...NO_FACTS, ...facts }).find((question) => question.label === label)?.proposal;
}

describe('hook questions', () => {
  it('hook questions: a hook with CRLF line endings asks every placeholder line, and the fill keeps the line endings and leaves none', () => {
    const crlf = HOOK.replaceAll('\n', '\r\n');
    const answers = Object.fromEntries(hookQuestions(crlf, NO_FACTS).map((question) => [question.label, 'none']));

    const filled = filledHookText(crlf, answers);

    expect({ asked: hookQuestions(crlf, NO_FACTS).length, counted: hookPlaceholders(crlf).length, left: hookPlaceholders(filled), endings: filled.split('\r\n').length }).toEqual({
      asked: 7,
      counted: 7,
      left: [],
      endings: crlf.split('\r\n').length,
    });
  });

  it("hook questions: a hand-edited line with words before the placeholder is asked, and the fill keeps the owner's words", () => {
    const edited = HOOK.replace(COMMIT_ASKS, '- **Commit:** husky, <ask the owner: where the hooks and the message rule are>');

    const filled = filledHookText(edited, { Commit: 'the hooks of `.husky`' });

    expect({ asked: hookQuestions(edited, NO_FACTS).length, counted: hookPlaceholders(edited).length, line: filled.split('\n').find((line) => line.startsWith('- **Commit:**')) }).toEqual({
      asked: 7,
      counted: 7,
      line: '- **Commit:** husky, the hooks of `.husky`',
    });
  });

  it('hook questions: an empty answer leaves the line asking', () => {
    const filled = filledHookText(HOOK, { Commit: '  ' });

    expect(hookPlaceholders(filled)).toContain(COMMIT_ASKS);
  });

  it.each<[string, Partial<ToolingFacts>, string, string | undefined]>([
    ['the npm init test script is no verification', { npmScripts: { test: 'echo "Error: no test specified" && exit 1' } }, 'Verification', undefined],
    ['an npm check script runs beside the tests', { npmScripts: { check: 'svelte-kit sync && svelte-check', test: 'vitest run' } }, 'Verification', "`npm run check && npm test`. One test: `npm test -- -t '<name>'`"],
    ['Nuxt generate regenerates no contract', { npmScripts: { generate: 'nuxt generate' } }, 'Contract regeneration', 'none'],
    ['a Poetry repository runs its tools through Poetry', { pythonTools: ['pytest'], pythonManager: 'poetry' }, 'Verification', "`poetry run pytest`. One test: `poetry run pytest -k '<name>'`"],
    ['a plain Python repository runs its tools as modules', { pythonTools: ['ruff', 'pytest'] }, 'Verification', "`python -m ruff check . && python -m pytest`. One test: `python -m pytest -k '<name>'`"],
    ['the gate places are typed by the owner', { workflows: ['.github/workflows/ci.yml'] }, 'Gate places', undefined],
  ])('hook proposals: %s', (_rule, facts, label, proposal) => {
    expect(proposalOf(facts, label)).toBe(proposal);
  });

  it('hook proposals: the gate places line shows what spec-run found and asks for the paid or shared places', () => {
    const gate = hookQuestions(HOOK, { ...NO_FACTS, workflows: ['.github/workflows/ci.yml'] }).find((question) => question.label === 'Gate places');

    expect(gate && hookLineText(gate)).toBe(
      'Gate places: where the product runs, and which places the owner starts because they cost money or are shared. spec-run found: this computer. CI: `.github/workflows/ci.yml`. Name the paid or shared places, or say none. Type the line for the hook.',
    );
  });
});
