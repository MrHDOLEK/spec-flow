import type { Settings } from '@anthropic-ai/claude-agent-sdk';

export type AuthorMarks = {
  readonly commit: string;
  readonly pullRequest: string;
  readonly sessionLink: boolean;
  readonly gitInstructions: boolean;
};

export const OWNER_AUTHOR_MARKS: AuthorMarks = { commit: '', pullRequest: '', sessionLink: false, gitInstructions: false };

export function authorMarkSettings(marks: AuthorMarks): Pick<Settings, 'attribution' | 'includeGitInstructions'> {
  return {
    attribution: { commit: marks.commit, pr: marks.pullRequest, sessionUrl: marks.sessionLink },
    includeGitInstructions: marks.gitInstructions,
  };
}
