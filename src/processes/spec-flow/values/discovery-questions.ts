import { lineText, logLines } from './note-format.ts';

const DISCOVERY_ANSWERED = 'discovery answered: ';

export const DISCOVERY_ASKER = 'analyst';
export const DISCOVERY_LIMIT = 10;
export const DISCOVERY_ANSWER_KEY = 'other';

export function discoveryMark(id: string): string {
  return `${DISCOVERY_ANSWERED}${id}`;
}

export function discoveryMarks(noteText: string | undefined): number {
  return logLines(noteText)
    .map(lineText)
    .filter((text) => text.startsWith(DISCOVERY_ANSWERED)).length;
}

export const DISCOVERY_REFUSALS = {
  recommendedWithoutOptions: (id: string) => `refused: ${id} has no options, so it names no recommended. A discovery question has neither`,
  optionsWithoutRecommended: (id: string) => `refused: ${id} has options and no recommended. Name the key of the option you recommend`,
  outsideWork: (ids: readonly string[]) =>
    `refused: ${ids.join(', ')} has no options. Only the ${DISCOVERY_ASKER} asks a discovery question, and only before it logs work written. Give each question its options and recommended`,
  overLimit: (answered: number, asked: number) =>
    `refused: ${answered} discovery questions of this spec have answers, and this call asks ${asked} more, over the limit of ${DISCOVERY_LIMIT}. Write ## Work now, and put the gaps into ## Clarify as closed questions`,
  agentWouldAnswer: (ids: readonly string[]) =>
    `refused: under the run's answer policy an agent would answer ${ids.join(', ')}, and a discovery question takes the owner's words. Write your assumption in ## Work instead`,
};
