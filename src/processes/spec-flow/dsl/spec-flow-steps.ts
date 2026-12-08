import { agentStep, checkedSequence, decidedLoop, humanGate, parallel, secondOpinion, task } from '../../../core/process-engine/dsl/index.ts';
import type { PlanNode } from '../../../core/process-engine/planning/index.ts';
import { CLOSE_STEP_ITEMS } from '../operators/index.ts';
import {
  type Actor,
  ARCHIVE_FACT,
  CARD_MOVE,
  CLOSE_FACT,
  CLOSE_HOST_STEPS,
  CLOSE_ITEM,
  CLOSE_SEQUENCE,
  DEVELOPER_ROUND,
  LOOP_BRANCH,
  loopBranchName,
  OWNER_QUESTIONS,
  STEP_RUNNER,
} from '../values/index.ts';

function loopBranches(actor: Actor): readonly PlanNode[] {
  const work = loopBranchName(actor, LOOP_BRANCH.work);
  return [
    agentStep(work, { brief: actor, runner: STEP_RUNNER.actors }),
    secondOpinion(loopBranchName(actor, LOOP_BRANCH.critique), { of: work, runner: STEP_RUNNER.critics }),
    humanGate(loopBranchName(actor, LOOP_BRANCH.clarify), OWNER_QUESTIONS),
    task(loopBranchName(actor, LOOP_BRANCH.feedback), CARD_MOVE),
  ];
}

export function actorLoop(actor: Actor): PlanNode {
  return decidedLoop(actor, loopBranches(actor));
}

export function developerRound(developer: Actor): PlanNode {
  return parallel(developer, DEVELOPER_ROUND, loopBranches(developer));
}

const CLOSE_ITEMS: readonly string[] = Object.values(CLOSE_ITEM);
const CLOSE_FACTS = [CLOSE_FACT.closedLine, ARCHIVE_FACT.chosen, ARCHIVE_FACT.place];

function itemRange(first: string, last: string): readonly string[] {
  return CLOSE_ITEMS.slice(CLOSE_ITEMS.indexOf(first), CLOSE_ITEMS.indexOf(last) + 1);
}

export function closeSteps(): readonly PlanNode[] {
  return Object.values(CLOSE_HOST_STEPS).map((name) => {
    const [first, last] = CLOSE_STEP_ITEMS[name];
    return checkedSequence(name, { sequence: CLOSE_SEQUENCE, items: itemRange(first, last), pivot: CLOSE_ITEM.specCommitted, facts: CLOSE_FACTS });
  });
}
