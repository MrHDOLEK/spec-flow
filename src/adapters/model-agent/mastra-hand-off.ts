import type { ProcessInputStepArgs, ProcessInputStepResult, Processor } from '@mastra/core/processors';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import type { TurnHost } from '../../core/process-engine/io/index.ts';
import { type HandOffGuard, handedOff } from '../../core/process-engine/operators/index.ts';
import { WRITE_HAND_OFF } from '../../core/process-engine/values/index.ts';
import { HAND_OFF_TEXT_DESCRIPTION, HAND_OFF_TOOL_DESCRIPTION } from '../../processes/spec-flow/values/index.ts';

type HandOffVerdict = { allowed: true } | { allowed: false; message: string };

type ToolApproval<Verdict> = (toolName: string, args: unknown) => Promise<Verdict>;

export const HAND_OFF_PROCESSOR_ID = 'context-hand-off';

type HandOffProcessor = Processor<typeof HAND_OFF_PROCESSOR_ID> & Required<Pick<Processor<typeof HAND_OFF_PROCESSOR_ID>, 'processInputStep'>>;

export function handOffProcessor(guard: HandOffGuard): HandOffProcessor {
  return {
    id: HAND_OFF_PROCESSOR_ID,
    processInputStep: ({ systemMessages }: ProcessInputStepArgs): ProcessInputStepResult | undefined => {
      const message = guard.message();
      if (message === undefined) return undefined;
      return { systemMessages: [...systemMessages, { role: 'system', content: message }] };
    },
  };
}

export function handOffApproval<Verdict>(guard: HandOffGuard, approve: ToolApproval<Verdict>): ToolApproval<Verdict | HandOffVerdict> {
  return async (toolName, args) => {
    const verdict = guard.decide(toolName);
    if (verdict.kind === 'deny') return { allowed: false, message: verdict.reason };
    return approve(toolName, args);
  };
}

export function handOffTool(host: Pick<TurnHost, 'handOff'>, guard: HandOffGuard) {
  return createTool({
    id: WRITE_HAND_OFF,
    description: HAND_OFF_TOOL_DESCRIPTION,
    inputSchema: z.object({ text: z.string().describe(HAND_OFF_TEXT_DESCRIPTION) }),
    execute: (input: { text: string }) => handedOff(guard, () => host.handOff(input.text)),
  });
}
