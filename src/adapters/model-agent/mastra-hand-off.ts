import type { ProcessInputStepArgs, ProcessInputStepResult, Processor } from '@mastra/core/processors';
import type { HandOffGuard } from '../../core/process-engine/operators/index.ts';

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
