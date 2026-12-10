export const DESK_LINE_LIMIT_BYTES = 8 * 1024;

export const DESK_QUEUE_LIMIT = 5;

export const LINE_TOO_LONG = 'not sent: the line is over 8 KiB';

export const QUEUE_FULL = `not sent: ${DESK_QUEUE_LIMIT} lines wait for the desk`;

export const DESK_NOT_AVAILABLE = 'the desk is not available: a plain line goes whole to the one actor at work';

export const DESK_STOPPED = 'desk stopped';

export function droppedLinesText(count: number): string {
  return `not sent: ${count} ${count === 1 ? 'line' : 'lines'}, the run stopped`;
}

export const DESK_CAP_REACHED = 'the desk took all its turns of this process: a plain line now goes whole to the one actor at work';

export function deskReplyLine(key: string, text: string): string {
  return `◆ ${key}: ${text}`;
}

export function deskFailedText(reason: string): string {
  return `the desk turn failed: ${reason}`;
}

export function deskNotOpenedText(reason: string): string {
  return `the desk did not open: ${reason}`;
}
