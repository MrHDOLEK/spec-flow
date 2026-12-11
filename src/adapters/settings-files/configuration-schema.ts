import { z } from 'zod';
import { DOCUMENTS_BACKENDS } from '#engine/values';
import { permissionSettings } from '#engine/rules';
import { ENGINE_SETTINGS, positiveWhole } from '#engine/values';
import { PERMISSION_MODES } from '#processes/spec-flow/io';
import { DESK_SETTINGS, SPEC_FLOW_SETTINGS } from '#processes/spec-flow/values';
import { RESEARCH_SETTINGS } from '#processes/research/values';

export { ACTOR_NAMES, actorSettingsSchema } from '#processes/spec-flow/values';
export type { ActorName, ActorProfile, ActorSettings } from '#processes/spec-flow/values';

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
      backend: z.enum(DOCUMENTS_BACKENDS),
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
  machine: z
    .object({
      claudeHome: z.string().min(1).optional(),
      claudeProgram: z.string().min(1).optional(),
      obsidianSettings: z.string().min(1).optional(),
      managedSettings: z.array(z.string().min(1)).optional(),
      secretFolders: z.array(z.string().min(1)).optional(),
      programFolders: z.array(z.string().min(1)).optional(),
    })
    .strict()
    .optional(),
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

const { notes, secrets, accounts, docker, machine, telemetry, serve } = ADAPTER_SETTINGS;
const PROCESS_SETTINGS = { ...ENGINE_SETTINGS, ...SPEC_FLOW_SETTINGS, ...RESEARCH_SETTINGS, ...DESK_SETTINGS, permissions: permissionSettings(PERMISSION_MODES) };
const { auto, context, limits, commits, language, permissions, environment, sandbox, rules, actors, ...addedSettings } = PROCESS_SETTINGS;

export const configurationSchema = z
  .object({ notes, secrets, accounts, docker, machine, sandbox, auto, telemetry, context, serve, limits, commits, language, permissions, environment, rules, actors, ...addedSettings })
  .strict();

export type RunConfiguration = z.infer<typeof configurationSchema>;
