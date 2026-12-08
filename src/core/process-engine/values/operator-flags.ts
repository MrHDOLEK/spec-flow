import { z } from 'zod';

const OPERATOR_PATHS = ['legacy', 'engine'] as const;

type OperatorPath = (typeof OPERATOR_PATHS)[number];

export const ENGINE_PATH: OperatorPath = 'engine';

export const operatorFlags = z
  .object({
    routedSteps: z.enum(OPERATOR_PATHS),
    agentTurn: z.enum(OPERATOR_PATHS),
    parallelSteps: z.enum(OPERATOR_PATHS),
    humanGate: z.enum(OPERATOR_PATHS),
  })
  .strict();

export type OperatorFlags = z.infer<typeof operatorFlags>;
