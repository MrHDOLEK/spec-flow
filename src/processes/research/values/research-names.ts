export const RESEARCH_PROCESS = 'research';

export const RESEARCH_TABLE = 'research_snapshots';

export const RESEARCH_ROUTE = 'research';

export const RESEARCHER_STEP = 'researcher';

export const CHECK_STEP = 'check';

export const DONE_STEP = 'done';

export type ResearchStep = typeof RESEARCHER_STEP | typeof CHECK_STEP;

export type ResearchPlace = ResearchStep | typeof DONE_STEP;

export const RESEARCH_RUNNERS = { researcher: 'researcher', secondModel: 'second-model' } as const;

export const RESEARCH_BRIEF = 'research';

export const REPORT_DOCUMENT = 'report';

export const REPORT_WRITTEN = 'report written';

export const ACCEPTED_VERDICT = 'accepted';

export const SEND_BACK_LIMIT = 3;

export const RESEARCH_TOOLS = { writeReport: 'write_report', appendMark: 'append_mark' } as const;

export const RESEARCH_CALLS_RULE = 'research-calls';

export const CHECK_FAILED_STOP = 'check-failed';

export const RESEARCH_ASK_MODE = 'ask';
