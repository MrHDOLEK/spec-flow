import { z } from 'zod';
import { EFFORTS, RUNNERS, type Runner, type SettingsShape } from '#engine/values';
import { RESEARCH_RUNNERS } from './research-names.ts';

const researchProfileSettings = z
  .object({
    runner: z.enum(RUNNERS),
    account: z.string().min(1),
    model: z.string().min(1).optional(),
    effort: z.enum(EFFORTS).optional(),
  })
  .strict();

export type ResearchRole = keyof typeof RESEARCH_RUNNERS;

export const RESEARCH_ROLES = Object.keys(RESEARCH_RUNNERS) as readonly ResearchRole[];

export const MODEL_RUNNER: Runner = 'mastra-agent';

export const BROWSING_ROLE: ResearchRole = 'researcher';

export const RESEARCH_SETTINGS = {
  research: z
    .object({
      researcher: researchProfileSettings,
      secondModel: researchProfileSettings,
    } satisfies Record<ResearchRole, typeof researchProfileSettings>)
    .strict(),
} as const satisfies SettingsShape;
