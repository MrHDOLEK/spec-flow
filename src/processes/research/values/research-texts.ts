import type { OpeningRefusal } from '#engine/values';
import { ACCEPTED_VERDICT, REPORT_WRITTEN, RESEARCH_RUNNERS, RESEARCH_TOOLS, SEND_BACK_LIMIT } from './research-names.ts';
import { MODEL_RUNNER, type ResearchRole } from './research-settings.ts';

export function researcherPrompt(topic: string, findings: readonly string[]): string {
  const asked = [
    `Research this topic: ${topic}.`,
    `Write the whole report in Markdown with the tool ${RESEARCH_TOOLS.writeReport}.`,
    `Then write the line "${REPORT_WRITTEN}" with the tool ${RESEARCH_TOOLS.appendMark}.`,
    'Name the source of each fact. Say what you could not find.',
  ];
  const sentBack = findings.at(-1);
  return sentBack === undefined ? asked.join('\n') : [...asked, '', 'A second model sent your last report back with these findings:', sentBack].join('\n');
}

export function checkPrompt(topic: string, report: string): string {
  return [
    `Check this report on the topic: ${topic}.`,
    'Look for claims without a source, wrong facts and parts of the topic that the report leaves out.',
    `Answer "${ACCEPTED_VERDICT}" on the first line if the report holds.`,
    'Otherwise list your findings, one per line.',
    '',
    report,
  ].join('\n');
}

const PLAIN_STYLE = [
  'Be concise. Use bullet points where a list fits. Use plain words, not corporate jargon.',
  'Do not praise the topic or the work, and do not agree to please. Say plainly what is wrong and show the fact.',
];

const SYSTEM_PROMPTS: Readonly<Record<string, string>> = {
  [RESEARCH_RUNNERS.researcher]: [
    'You are the researcher of one research.',
    'You read sources on the web and write one report on the topic.',
    'You write no file and run no shell command.',
    `The tools ${RESEARCH_TOOLS.writeReport} and ${RESEARCH_TOOLS.appendMark} keep your work.`,
    ...PLAIN_STYLE,
  ].join('\n'),
  [RESEARCH_RUNNERS.secondModel]: [
    'You are the second model of one research.',
    'You check a report that another model wrote.',
    'You change nothing and call no tool. You answer with text only.',
    ...PLAIN_STYLE,
  ].join('\n'),
};

export function researchSystemPrompt(runner: string): string {
  const prompt = SYSTEM_PROMPTS[runner];
  if (prompt === undefined) throw new Error(`research has no system prompt for the runner ${runner}`);
  return prompt;
}

export const REPORT_KEPT = 'the report is kept';

export const MARK_KEPT = 'the line is kept';

export const STOP_KEPT = 'the stop is kept';

export const NO_HAND_OFF = 'research keeps no hand-off: end the turn instead';

export const HUMAN_AWAY = 'no human answers this research';

export const WRITE_REPORT_DESCRIPTION = 'Keep the whole report of this research, in Markdown. A later call replaces it.';

export const APPEND_MARK_DESCRIPTION = `Write one line into the record of this research, such as "${REPORT_WRITTEN}".`;

export const RESEARCH_CALLS_LINES = ['refuses a call that writes a file or runs a shell command', 'lets an agent tool pass', 'leaves a read to the rules of the launch: its read places and the ask rules of the configuration'];

function settingOf(role: ResearchRole): string {
  return `research.${role}`;
}

export function missingModelKeyText(role: ResearchRole, model: string, variables: readonly string[]): string {
  const named = variables.join(' or ');
  return `refused: the model ${model} of ${settingOf(role)} needs the key ${named} in the environment. Set ${named} and start the research again.`;
}

export function missingModelText(role: ResearchRole): string {
  return `refused: ${settingOf(role)} runs on ${MODEL_RUNNER} and names no model. Set ${settingOf(role)}.model and start the research again.`;
}

export function unknownProviderText(role: ResearchRole, model: string): string {
  return `refused: the model ${model} of ${settingOf(role)} names no provider that the model agent knows. Name the model as provider/model.`;
}

export function providerModelText(role: ResearchRole, model: string, runner: string): string {
  return `refused: ${settingOf(role)} runs on ${runner}, which takes no provider/model name, and names the model ${model}. Set ${settingOf(role)}.model to a Claude model name and start the research again.`;
}

export function browserRefusalText(role: ResearchRole, reason: string): string {
  return `refused: ${settingOf(role)} runs on ${MODEL_RUNNER} and browses the web in Chromium, which did not start: ${reason}. Run spec-run install and start the research again.`;
}

export function accountRefusalText(role: ResearchRole, reason: string): string {
  return `refused: ${settingOf(role)}: ${reason}. Add the account to accounts or name another one.`;
}

export const RESEARCH_ASK_LINES = ['a human answers every call that no rule decides'];

export const BEYOND_ROUTE = 'the research route named a step that the definition does not hold';

export function missingMarkText(step: string): string {
  return `the ${step} turn ended without the line "${REPORT_WRITTEN}"`;
}

export function sentBackTooOftenText(): string {
  return `the second model sent the report back ${SEND_BACK_LIMIT} times`;
}

export function turnFailedText(step: string, reason: string): string {
  return `the ${step} turn failed: ${reason}`;
}

export function turnStoppedText(step: string, kind: string): string {
  return `the ${step} turn stopped: ${kind}`;
}

export const ABORTED_STOP = 'aborted';

export const ABORTED_TEXT = 'the research stopped on a hang-up or an interrupt';

export function openingRefusalText(key: string, refusal: OpeningRefusal): string {
  if (refusal.kind === 'held') return `the research ${key} is held by another process`;
  if (refusal.kind === 'resumable') return `the research ${key} is ${refusal.status}`;
  if (refusal.kind === 'guard') return `the research ${key} was refused: ${refusal.reason}`;
  return `the research ${key} has nothing to resume`;
}
