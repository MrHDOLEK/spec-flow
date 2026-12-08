import type { StepContextSource } from '../io/index.ts';
import type { ContextAttachment, ContextMoment, ContextPart, PlaceFacts } from '../values/index.ts';

type StepContextSources = Readonly<Record<string, StepContextSource>>;

export async function stepContext(attachments: readonly ContextAttachment[], sources: StepContextSources, place: PlaceFacts, moment: ContextMoment): Promise<readonly ContextPart[]> {
  const parts: ContextPart[] = [];
  for (const attachment of attachments.filter((candidate) => candidate.moment === moment)) {
    const source = sources[attachment.key];
    if (source) parts.push(...(await source.read(attachment.options, place)));
  }
  return parts;
}

export function contextText(parts: readonly ContextPart[]): string {
  return parts.map((part) => `### ${part.title} (${part.origin})\n\n${part.text.trimEnd()}`).join('\n\n');
}
