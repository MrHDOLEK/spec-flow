import { z } from 'zod';
import type { AgentOperation } from '#engine/api';
import { sectionOf } from '#lib/markdown-sections';
import {
  DESK_OPERATION_DESCRIPTIONS,
  DESK_OPERATION_NAMES,
  type DeskOperationName,
  deskShapes,
  FORWARD_ONCE,
  NO_OPEN_DESK_TURN,
  NO_RECENT_LINES,
  noSectionText,
  NOTHING_YET,
  REPLY_SHOWN,
} from '../values/index.ts';
import type { RunMachine } from '../io/index.ts';
import { type DeskTurnLine, type DeskTurns, type RunControl, tellTo } from '../operators/index.ts';

type DeskCall = (args: Readonly<Record<string, unknown>>) => Promise<string>;

function shownLines<Machine extends RunMachine>(control: RunControl<Machine>, lines: readonly string[], empty: string): string {
  return lines.length === 0 ? empty : lines.map((line) => control.redactor.redact(line)).join('\n');
}

function inTurn(desk: DeskTurns, work: (turn: DeskTurnLine) => Promise<string>): Promise<string> {
  const turn = desk.current();
  return turn === undefined ? Promise.resolve(NO_OPEN_DESK_TURN) : work(turn);
}

function deskCalls<Machine extends RunMachine>(control: RunControl<Machine>, desk: DeskTurns): Record<DeskOperationName, DeskCall> {
  return {
    reply: (args) =>
      inTurn(desk, async (turn) => {
        const { text } = z.object(deskShapes.reply).parse(args);
        control.deskReply(text);
        turn.replied(text);
        return REPLY_SHOWN;
      }),
    forward: (args) =>
      inTurn(desk, async (turn) => {
        const { target } = z.object(deskShapes.forward).parse(args);
        if (!turn.forwardOnce()) return FORWARD_ONCE;
        const outcome = await tellTo(control, target, turn.line);
        if (outcome.kind === 'refused') {
          turn.forwardRefused();
          return outcome.reason;
        }
        turn.forwarded(outcome.reply);
        control.printLine(outcome.reply);
        return outcome.reply;
      }),
    status: async () => shownLines(control, control.statusLines(), NOTHING_YET),
    note_section: async (args) => {
      const { actor, section } = z.object(deskShapes.note_section).parse(args);
      return shownLines(control, sectionOf((await control.record.noteText(actor)) ?? '', section), noSectionText(actor, section));
    },
    spec_log: async () => shownLines(control, await control.record.specLog(), NOTHING_YET),
    run_events: async () => shownLines(control, control.recentLines(), NO_RECENT_LINES),
  };
}

export function deskTools<Machine extends RunMachine>(control: RunControl<Machine>, desk: DeskTurns): readonly AgentOperation[] {
  const calls = deskCalls(control, desk);
  return DESK_OPERATION_NAMES.map((name) => ({ name, description: DESK_OPERATION_DESCRIPTIONS[name], inputSchema: deskShapes[name], call: calls[name] }));
}
