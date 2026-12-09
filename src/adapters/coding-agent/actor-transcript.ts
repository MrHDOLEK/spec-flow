import type { StreamEvent } from './actor-stream.ts';
import type { TranscriptEvent } from '../../core/process-engine/values/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';

const SUMMARY_CHARACTERS = 120;
const ELLIPSIS = '…';
const WHITESPACE_RUN = /\s+/g;
const LINE_BREAK = /\r?\n/;
const STREAM_EVENT = 'stream_event';
const BLOCK_DELTA = 'content_block_delta';
const TEXT_DELTA = 'text_delta';
const INPUT_KEYS = ['file_path', 'notebook_path', 'path', 'command', 'pattern', 'url', 'query', 'skill', 'description', 'prompt'];

type Part = { type?: unknown; text?: unknown; id?: unknown; name?: unknown; input?: unknown; tool_use_id?: unknown; is_error?: unknown; content?: unknown };

type StreamedDelta = { type?: unknown; delta?: { type?: unknown; text?: unknown } };

function shortLine(text: string): string {
  const line = text.replace(WHITESPACE_RUN, ' ').trim();
  return line.length > SUMMARY_CHARACTERS ? `${line.slice(0, SUMMARY_CHARACTERS - 1)}${ELLIPSIS}` : line;
}

function firstLine(text: string): string {
  return text.split(LINE_BREAK).find((line) => line.trim() !== '') ?? '';
}

function filledText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function inputText(input: unknown): string {
  if (typeof input === 'string') return input;
  if (typeof input !== 'object' || input === null) return '';
  const record = input as Record<string, unknown>;
  const named = INPUT_KEYS.map((key) => record[key]).find(filledText) ?? Object.values(record).find(filledText);
  if (named !== undefined) return named;
  return Object.keys(record).length === 0 ? '' : JSON.stringify(record);
}

export function inputSummary(input: unknown, redactor: Redactor): string {
  return shortLine(redactor.redact(inputText(input)));
}

function isPart(value: unknown): value is Part {
  return typeof value === 'object' && value !== null;
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(isPart)
    .flatMap((part) => (part.type === 'text' && typeof part.text === 'string' ? [part.text] : []))
    .join('\n');
}

function parts(event: StreamEvent): Part[] {
  const message = event.message as { content?: unknown } | undefined;
  return Array.isArray(message?.content) ? message.content.filter(isPart) : [];
}

function parentCall(event: StreamEvent): string | undefined {
  return typeof event.parent_tool_use_id === 'string' && event.parent_tool_use_id !== '' ? event.parent_tool_use_id : undefined;
}

function textDelta(event: StreamEvent): string {
  const streamed = event.event as StreamedDelta | undefined;
  if (streamed?.type !== BLOCK_DELTA || streamed.delta?.type !== TEXT_DELTA) return '';
  return typeof streamed.delta.text === 'string' ? streamed.delta.text : '';
}

function toolCall(owner: string, part: Part, redactor: Redactor): TranscriptEvent[] {
  if (part.type !== 'tool_use') return [];
  const id = typeof part.id === 'string' ? part.id : '';
  const name = typeof part.name === 'string' ? part.name : 'unknown';
  return [{ kind: 'tool-call', agentKey: owner, id, name, shortForm: inputSummary(part.input, redactor) }];
}

function assistantEvents(owner: string, part: Part, redactor: Redactor): TranscriptEvent[] {
  if (part.type === 'text' && filledText(part.text)) return [{ kind: 'text', agentKey: owner, text: part.text }];
  return toolCall(owner, part, redactor);
}

function userEvents(owner: string, part: Part, redactor: Redactor): TranscriptEvent[] {
  if (part.type !== 'tool_result' || typeof part.tool_use_id !== 'string') return [];
  const summary = shortLine(firstLine(redactor.redact(resultText(part.content))));
  return [{ kind: 'tool-result', agentKey: owner, id: part.tool_use_id, ok: part.is_error !== true, shortForm: summary }];
}

function subAgentEvents(owner: string, event: StreamEvent, parent: string, redactor: Redactor): TranscriptEvent[] {
  if (event.type !== 'assistant') return [];
  return parts(event).flatMap((part) => toolCall(owner, part, redactor).map((call) => ({ ...call, parent })));
}

export function transcriptEvents(owner: string, event: StreamEvent, redactor: Redactor): TranscriptEvent[] {
  const parent = parentCall(event);
  if (parent !== undefined) return subAgentEvents(owner, event, parent, redactor);
  if (event.type === STREAM_EVENT) {
    const delta = textDelta(event);
    return delta === '' ? [] : [{ kind: 'text-delta', agentKey: owner, delta }];
  }
  if (event.type === 'assistant') return parts(event).flatMap((part) => assistantEvents(owner, part, redactor));
  if (event.type === 'user') return parts(event).flatMap((part) => userEvents(owner, part, redactor));
  return [];
}
