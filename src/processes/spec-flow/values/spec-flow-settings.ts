import { z } from 'zod';
import { ANY_PUBLIC_HOST, EFFORTS, placedPaths, positiveWhole, RUNNERS, SANDBOX_KINDS, type SettingsShape, settingNames } from '#engine/values';

export const ACTOR_NAMES = ['analyst', 'researcher', 'architect', 'developer', 'qa', 'critic', 'close', 'postmortem'] as const;
export type ActorName = (typeof ACTOR_NAMES)[number];

const actorSandbox = z
  .object({
    kind: z.enum(SANDBOX_KINDS).optional(),
    write: placedPaths,
    read: placedPaths,
    denyRead: placedPaths,
    denyWrite: placedPaths,
    domains: settingNames.describe('Hosts the actor reaches. * lets WebFetch reach every public web host except the git hosts; the shell ignores *.'),
  })
  .strict();

const actorPrompt = z
  .object({
    brief: z.string().min(1),
    references: settingNames,
  })
  .strict();

const actorCredentials = z
  .object({
    sshKey: z.string().min(1).optional(),
    ghLogin: z.string().min(1).optional(),
  })
  .strict();

const ACTOR_PUBLIC_HOST_REFUSAL = `an actor's browser.hosts may not hold ${ANY_PUBLIC_HOST}: only research opens the public web`;

const actorBrowserHosts = z.array(
  z
    .string()
    .min(1)
    .refine((host) => host.trim() !== ANY_PUBLIC_HOST, ACTOR_PUBLIC_HOST_REFUSAL),
);

const actorBrowser = z
  .object({
    hosts: actorBrowserHosts,
  })
  .strict();

export const actorSettingsSchema = z
  .object({
    runner: z.enum(RUNNERS),
    account: z.string().min(1),
    model: z.string().min(1).optional(),
    effort: z.enum(EFFORTS).optional(),
    prompt: actorPrompt,
    tools: settingNames,
    allow: settingNames,
    deny: settingNames,
    ask: settingNames,
    sandbox: actorSandbox,
    browser: actorBrowser,
    mcpServers: settingNames,
    plugins: settingNames,
    skills: settingNames,
    environment: settingNames,
    credentials: actorCredentials,
  })
  .strict();

export type ActorSettings = z.infer<typeof actorSettingsSchema>;

export const SPEC_FLOW_SETTINGS = {
  limits: z
    .object({
      rounds: positiveWhole,
      critics: positiveWhole,
      reentries: positiveWhole,
      stallMinutes: positiveWhole,
      taskMinutes: positiveWhole,
      permissionMinutes: positiveWhole,
    })
    .strict(),
  commits: z
    .object({
      check: z.string().min(1),
      body: z.boolean(),
      trailers: z.boolean(),
      noVerify: z.boolean(),
    })
    .strict(),
  actors: z
    .object(Object.fromEntries(ACTOR_NAMES.map((name) => [name, actorSettingsSchema])) as Record<ActorName, typeof actorSettingsSchema>)
    .strict(),
} as const satisfies SettingsShape;
