import { errorText } from '../../../lib/error-text/index.ts';
import type { PostAction } from '../io/index.ts';
import type { ActionAttachment, ActionFacts, ActionReport, PlaceFacts, SequenceEntry, SequenceFacts } from '../values/index.ts';
import type { CheckedItem } from './checked-sequence.ts';

type PostActions = Readonly<Record<string, PostAction>>;

export type ActionItemParts = {
  readonly actions: PostActions;
  place(): Promise<PlaceFacts>;
  answer(action: ActionAttachment, facts: SequenceFacts): Promise<SequenceFacts>;
  report(key: string, report: ActionReport, facts: SequenceFacts): Promise<void>;
};

const NOT_YET = async (): Promise<boolean> => false;
const READ_BACK_PASSES = async (): Promise<string | undefined> => undefined;

export function actionReportLine(key: string, report: ActionReport): string {
  return report.kind === 'done' ? `${key}: ${report.line}` : `${key} ${report.kind}: ${report.reason}`;
}

async function ranAction(post: PostAction, input: ActionFacts): Promise<ActionReport> {
  try {
    return await post.after(input);
  } catch (error) {
    return { kind: 'failed', reason: errorText(error) };
  }
}

async function answered(action: ActionAttachment, facts: SequenceFacts, parts: ActionItemParts): Promise<SequenceFacts> {
  if (action.when === undefined || facts[action.when] !== undefined) return facts;
  return { ...facts, ...(await parts.answer(action, facts)) };
}

function actionItem(action: ActionAttachment, parts: ActionItemParts): CheckedItem {
  return {
    name: action.key,
    check: NOT_YET,
    async act(before) {
      const facts = await answered(action, before, parts);
      const post = parts.actions[action.key];
      const report: ActionReport =
        action.when !== undefined && facts[action.when] !== true
          ? { kind: 'skipped', reason: `${action.when} is not chosen` }
          : post
            ? await ranAction(post, { facts, options: action.options, place: await parts.place() })
            : { kind: 'skipped', reason: 'no post action has this key' };
      await parts.report(action.key, report, facts);
      return facts;
    },
    readBack: READ_BACK_PASSES,
  };
}

export function withActionItems(items: readonly CheckedItem[], entries: readonly SequenceEntry[], parts: ActionItemParts): readonly CheckedItem[] {
  const before = new Map<string, ActionAttachment[]>();
  let waiting: ActionAttachment[] = [];
  for (const entry of entries) {
    if (entry.kind === 'action') {
      waiting.push(entry.action);
      continue;
    }
    before.set(entry.name, waiting);
    waiting = [];
  }
  return items.flatMap((item) => [...(before.get(item.name) ?? []).map((action) => actionItem(action, parts)), item]);
}
