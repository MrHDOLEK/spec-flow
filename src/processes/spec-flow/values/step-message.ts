export type StepFacts = { specId: string; title: string; folder: string; branch: string; date: string; instruction: string };

export function stepMessage(facts: StepFacts): string {
  return [
    '## This step',
    '',
    `Spec ${facts.specId}, ${facts.title}. Working folder: ${facts.folder}. Branch: ${facts.branch}. Today: ${facts.date}.`,
    '',
    facts.instruction,
  ].join('\n');
}
