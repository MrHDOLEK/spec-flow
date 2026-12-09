import type { Options, Settings } from '@anthropic-ai/claude-agent-sdk';

const OWNER_AUTHOR_MARKS: Pick<Settings, 'attribution' | 'includeGitInstructions'> = {
  attribution: { commit: '', pr: '', sessionUrl: false },
  includeGitInstructions: false,
};

export function withAuthorMarks(settings: Options['settings']): Options['settings'] {
  if (typeof settings === 'string') return settings;
  return { ...settings, ...OWNER_AUTHOR_MARKS };
}
