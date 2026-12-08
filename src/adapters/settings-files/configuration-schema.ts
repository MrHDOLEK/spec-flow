import { z } from 'zod';
import { NOTES_BACKENDS } from '../../core/process-engine/io/index.ts';
import { positiveWhole } from '../../core/process-engine/values/index.ts';
import { specFlow } from '../../processes/spec-flow/dsl/index.ts';

export { ACTOR_NAMES, actorSettingsSchema } from '../../processes/spec-flow/values/index.ts';
export type { ActorName, ActorSettings } from '../../processes/spec-flow/values/index.ts';

const accountSettings = z
  .object({
    home: z.string().min(1).optional(),
  })
  .strict();

const otlpEndpoint = z
  .object({
    endpoint: z.url(),
    protocol: z.enum(['http/protobuf', 'http/json', 'grpc']),
    headerSecret: z.string().min(1).optional(),
  })
  .strict();

const ADAPTER_SETTINGS = {
  notes: z
    .object({
      backend: z.enum(NOTES_BACKENDS),
      vault: z.string().min(1),
      folder: z.string().min(1).optional(),
    })
    .strict(),
  secrets: z
    .object({
      source: z.enum(['1password', 'file']),
      checkModelInput: z.boolean(),
    })
    .strict(),
  accounts: z.record(z.string().min(1), accountSettings),
  docker: z
    .object({
      host: z.string().min(1).optional(),
    })
    .strict(),
  telemetry: z
    .object({
      otlp: otlpEndpoint.optional(),
      heartbeatSeconds: positiveWhole,
    })
    .strict(),
  serve: z
    .object({
      host: z.string().min(1),
      port: z.number().int().min(1).max(65_535),
      answerWaitMinutes: positiveWhole,
    })
    .strict(),
} as const;

const { notes, secrets, accounts, docker, telemetry, serve } = ADAPTER_SETTINGS;
const { auto, context, limits, commits, language, permissions, environment, rules, actors, ...addedSettings } = specFlow.settings;

export const configurationSchema = z
  .object({ notes, secrets, accounts, docker, auto, telemetry, context, serve, limits, commits, language, permissions, environment, rules, actors, ...addedSettings })
  .strict();

export type RunConfiguration = z.infer<typeof configurationSchema>;
