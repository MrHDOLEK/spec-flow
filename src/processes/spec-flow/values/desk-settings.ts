import { z } from 'zod';
import { EFFORTS, positiveWhole, RUNNERS, type SettingsShape } from '#engine/values';

export const DESK_SETTINGS = {
  desk: z
    .object({
      on: z.boolean().describe('false turns the desk off: a plain line then goes whole to the one working actor'),
      runner: z.enum(RUNNERS).describe('the runner of each desk turn'),
      account: z.string().min(1).describe('the account home that the desk runs under'),
      model: z.string().min(1).optional().describe('the model of the desk'),
      effort: z.enum(EFFORTS).optional().describe('the effort of each desk turn'),
      stallMinutes: positiveWhole.describe('the minutes a desk turn may go without a tool call before it stalls and ends'),
      turnsPerRun: positiveWhole.describe('the most desk turns in one process: each start or resume counts from 0'),
    })
    .strict(),
} as const satisfies SettingsShape;

export type DeskSettings = z.infer<typeof DESK_SETTINGS.desk>;
