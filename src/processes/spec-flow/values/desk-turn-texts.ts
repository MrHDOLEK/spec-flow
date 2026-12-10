export const DESK_EXCHANGE_LIMIT = 3;

export type DeskExchange = { readonly line: string; readonly answer: string };

export function forwardTargetRefusal(target: string): string {
  return `refused: forward takes one actor or slice name, or a pane role such as developer 2, not "${target}"`;
}

export function unknownTargetRefusal(target: string, working: readonly string[]): string {
  const atWork = working.length > 0 ? working.join(', ') : 'none';
  return `refused: ${target} is no actor or slice of this run. At work now: ${atWork}`;
}

export const FORWARD_ONCE = "refused: this owner's line went to an actor already. forward runs once per owner line";

export const NO_OPEN_DESK_TURN = 'refused: no owner line waits for the desk now';

export const REPLY_SHOWN = 'shown to the owner';

export const DESK_CALL_REFUSAL = 'the desk calls only its own operations';

export const DESK_ASK_REFUSAL = 'refused: the desk asks the owner nothing. Answer with reply, or pass the line with forward';

export const DESK_STOP_REFUSAL = 'refused: the desk stops nothing. Tell the owner to press Esc';

export const DESK_HAND_OFF_REFUSAL = 'refused: the desk writes no hand-off';

export const NO_RECENT_LINES = 'no progress line yet in this process';

export function forwardedAnswer(reply: string): string {
  return `passed on: ${reply}`;
}

export function deskTurnPrompt(line: string, exchanges: readonly DeskExchange[]): string {
  const earlier = exchanges.flatMap((exchange) => [`owner: ${exchange.line}`, `desk: ${exchange.answer}`]);
  return [...(earlier.length > 0 ? ['The last lines between the owner and you, oldest first:', ...earlier, ''] : []), "The owner's line:", line].join('\n');
}

export const NOTHING_YET = 'nothing to read yet';

export function noSectionText(note: string, section: string): string {
  return `the note ${note} has no section ## ${section} yet`;
}
