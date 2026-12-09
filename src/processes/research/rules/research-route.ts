import { ACCEPTED_VERDICT, DONE_STEP, type ResearchExecution, type ResearchStep } from '../values/index.ts';

export type ReportVerdict = { readonly kind: 'accepted' } | { readonly kind: 'sent-back'; readonly findings: string };

export function nextResearchStep(execution: Pick<ResearchExecution, 'step'>): ResearchStep | undefined {
  return execution.step === DONE_STEP ? undefined : execution.step;
}

export function reportVerdict(text: string): ReportVerdict {
  const firstLine = text.trim().split('\n')[0]?.trim().toLowerCase() ?? '';
  return firstLine === ACCEPTED_VERDICT ? { kind: 'accepted' } : { kind: 'sent-back', findings: text.trim() };
}
