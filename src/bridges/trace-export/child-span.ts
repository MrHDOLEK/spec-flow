import { SpanType } from '@mastra/core/observability';

type SpanOpener<Child> = { createChildSpan(options: { type: SpanType.GENERIC; name: string }): Child };

export function genericChildSpan<Child>(parent: SpanOpener<Child> | undefined, name: string): Child | undefined {
  return parent?.createChildSpan({ type: SpanType.GENERIC, name });
}
