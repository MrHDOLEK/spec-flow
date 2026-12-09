import { describe, expect, it } from 'vitest';
import { checkedDefinition, type PartKeys } from '../core/process-engine/api/index.ts';
import { beforeItem, when } from '../core/process-engine/dsl/index.ts';
import type { PostAction } from '../core/process-engine/io/index.ts';
import { type ActionItemParts, actionReportLine, type SequenceRecord, withActionItems } from '../core/process-engine/operators/index.ts';
import { sequencesAfter } from '../core/process-engine/reducers/index.ts';
import { NO_PROGRESS, type Sequences } from '../core/process-engine/values/index.ts';
import { specFlow } from '../processes/spec-flow/dsl/index.ts';
import { CLOSE_STEP_ITEMS, type CloseWork, closeSaga } from '../processes/spec-flow/operators/index.ts';
import { CLOSE_ITEM, CLOSE_SEQUENCE, SPEC_KIT } from '../processes/spec-flow/values/index.ts';
import type { SpecFlowCopy } from '../run-continuity/legacy-engine.fixture.ts';

const RELEASE_NOTES = 'release-notes';

function releaseNotes(acts: string[]): PostAction {
  return {
    key: RELEASE_NOTES,
    after: async ({ place }) => {
      acts.push(RELEASE_NOTES);
      return { kind: 'done', line: `notes of ${place.subjectKey} written`, paths: [`Releases/${place.subjectKey}.md`] };
    },
    describe: () => ({ title: RELEASE_NOTES, lines: ['writes the release notes of the subject before its worktree goes'], parts: [] }),
  };
}

const KEYS: PartKeys = { context: { [SPEC_KIT.source]: { carriesPlanText: true } }, actions: [SPEC_KIT.archive, RELEASE_NOTES] };

const withReleaseNotes: SpecFlowCopy = { ...specFlow, actions: [...specFlow.actions, beforeItem(CLOSE_SEQUENCE, CLOSE_ITEM.worktreeClosed, RELEASE_NOTES, {})] };

function closedWork(acts: string[]): CloseWork {
  const acted = (item: string) => async () => {
    acts.push(item);
  };
  return {
    opensPullRequest: false,
    closeTurn: async () => 'closed',
    closeSpec: acted(CLOSE_ITEM.specClosed),
    specClosed: async () => true,
    moveCardDone: acted(CLOSE_ITEM.cardDone),
    deleteSummary: acted(CLOSE_ITEM.summaryDeleted),
    postmortem: acted(CLOSE_ITEM.postmortemTurn),
    postmortemEnded: async () => true,
    commitSpec: acted(CLOSE_ITEM.specCommitted),
    pullRequest: acted(CLOSE_ITEM.pullRequest),
    closeWorktree: acted(CLOSE_ITEM.worktreeClosed),
  };
}

function memoryRecord(): SequenceRecord {
  let sequences: Sequences | undefined;
  return {
    progress: (sequence) => sequences?.[sequence] ?? NO_PROGRESS,
    apply: async (event) => {
      sequences = sequencesAfter(sequences, event);
    },
  };
}

function actionParts(action: PostAction, lines: string[]): ActionItemParts {
  return {
    actions: { [RELEASE_NOTES]: action },
    place: async () => ({ subjectKey: 'ZZ-1', workingFolder: '/work', branch: 'ZZ-1', indexDocument: 'Tickets/ZZ-1/_index.md' }),
    answer: async () => ({}),
    report: async (key, report) => {
      lines.push(actionReportLine(key, report));
    },
  };
}

describe('E4 scenario', () => {
  it('a post action defined here and attached before the worktree item of a copy runs in the close, after the commit and before the worktree goes', async () => {
    const acts: string[] = [];
    const lines: string[] = [];
    const planned = checkedDefinition(withReleaseNotes, KEYS);
    if (planned.kind === 'refused') throw new Error(planned.refusals.map((refusal) => refusal.reason).join('; '));
    const parts = actionParts(releaseNotes(acts), lines);
    const [first, last] = CLOSE_STEP_ITEMS.postmortem;

    const outcome = await closeSaga(closedWork(acts), (items) => withActionItems(items, planned.plan.sequences[CLOSE_SEQUENCE] ?? [], parts)).items(first, last, memoryRecord());

    expect(outcome).toEqual({ kind: 'done' });
    expect(acts.slice(-3)).toEqual([CLOSE_ITEM.specCommitted, RELEASE_NOTES, CLOSE_ITEM.worktreeClosed]);
    expect(lines).toContain(`${RELEASE_NOTES}: notes of ZZ-1 written`);
  });

  it('a post action that throws writes a failed line, and the close still closes the worktree', async () => {
    const acts: string[] = [];
    const lines: string[] = [];
    const planned = checkedDefinition(withReleaseNotes, KEYS);
    if (planned.kind === 'refused') throw new Error(planned.refusals.map((refusal) => refusal.reason).join('; '));
    const broken: PostAction = {
      ...releaseNotes(acts),
      after: async () => {
        throw new Error('the notes folder is gone');
      },
    };
    const parts = actionParts(broken, lines);
    const [first, last] = CLOSE_STEP_ITEMS.postmortem;

    const outcome = await closeSaga(closedWork(acts), (items) => withActionItems(items, planned.plan.sequences[CLOSE_SEQUENCE] ?? [], parts)).items(first, last, memoryRecord());

    expect(outcome).toEqual({ kind: 'done' });
    expect(lines).toContain(`${RELEASE_NOTES} failed: the notes folder is gone`);
    expect(acts.at(-1)).toBe(CLOSE_ITEM.worktreeClosed);
  });

  it('the planner refuses a copy whose post action waits on a fact that its sequence does not declare', () => {
    const undeclared: SpecFlowCopy = { ...specFlow, actions: [...specFlow.actions, when('notesChosen', beforeItem(CLOSE_SEQUENCE, CLOSE_ITEM.worktreeClosed, RELEASE_NOTES, {}))] };

    const planned = checkedDefinition(undeclared, KEYS);

    expect(planned.kind === 'refused' ? planned.refusals.map((refusal) => refusal.rule) : []).toEqual(['declared-facts']);
  });
});
