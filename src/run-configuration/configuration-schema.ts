import { z } from 'zod';
import { PATH_TOKENS, EFFORTS, RUNNERS, DECISION_KINDS, SANDBOX_KINDS, LANGUAGES } from '../core/process-engine/values/index.ts';
import { modeNamed } from '../core/process-engine/rules/index.ts';
import { specFlow } from '../processes/spec-flow/dsl/index.ts';
import { NOTES_BACKENDS } from '../core/process-engine/io/index.ts';

export const ACTOR_NAMES = ['analyst', 'researcher', 'architect', 'developer', 'qa', 'critic', 'close', 'postmortem'] as const;
export type ActorName = (typeof ACTOR_NAMES)[number];

const names = z.array(z.string().min(1));

const [FIRST_MODE = '', ...OTHER_MODES] = specFlow.permissions.map((mode) => mode.name);
const MODE_NAMES: [string, ...string[]] = [FIRST_MODE, ...OTHER_MODES];

function modeRankOf(name: string): number {
  return modeNamed(specFlow.permissions, name)?.rank ?? Number.POSITIVE_INFINITY;
}

const PATH_TOKEN = /\{[^}]*\}/g;
const KNOWN_TOKENS: readonly string[] = PATH_TOKENS;

const placedPath = z
  .string()
  .min(1)
  .superRefine((path, context) => {
    for (const [token] of path.matchAll(PATH_TOKEN)) {
      if (!KNOWN_TOKENS.includes(token)) context.addIssue({ code: 'custom', message: `unknown path token ${token}; known: ${PATH_TOKENS.join(', ')}` });
    }
  });

const paths = z.array(placedPath);

const actorSandbox = z
  .object({
    kind: z.enum(SANDBOX_KINDS),
    write: paths,
    read: paths,
    denyRead: paths,
    denyWrite: paths,
    domains: names,
  })
  .strict();

const actorPrompt = z
  .object({
    brief: z.string().min(1),
    references: names,
  })
  .strict();

const actorCredentials = z
  .object({
    sshKey: z.string().min(1).optional(),
    ghLogin: z.string().min(1).optional(),
  })
  .strict();

const actorBrowser = z
  .object({
    hosts: names,
  })
  .strict();

export const actorSettingsSchema = z
  .object({
    runner: z.enum(RUNNERS),
    account: z.string().min(1),
    model: z.string().min(1).optional(),
    effort: z.enum(EFFORTS).optional(),
    prompt: actorPrompt,
    tools: names,
    allow: names,
    deny: names,
    ask: names,
    sandbox: actorSandbox,
    browser: actorBrowser,
    mcpServers: names,
    plugins: names,
    skills: names,
    environment: names,
    credentials: actorCredentials,
  })
  .strict();

const positiveWhole = z.number().int().positive();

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

export const configurationSchema = z
  .object({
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
    auto: z
      .object({
        waitFor: z.array(z.enum(DECISION_KINDS)),
      })
      .strict(),
    telemetry: z
      .object({
        otlp: otlpEndpoint.optional(),
        heartbeatSeconds: positiveWhole,
      })
      .strict(),
    context: z
      .object({
        limitTokens: positiveWhole,
        windowTokens: positiveWhole,
        handOffGraceCalls: positiveWhole,
      })
      .strict(),
    serve: z
      .object({
        host: z.string().min(1),
        port: z.number().int().min(1).max(65_535),
        answerWaitMinutes: positiveWhole,
      })
      .strict(),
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
    language: z
      .object({
        owner: z.enum(LANGUAGES),
        record: z.enum(LANGUAGES),
        knowledge: z.enum(LANGUAGES),
      })
      .strict(),
    permissions: z
      .object({
        start: z.enum(MODE_NAMES),
        highest: z.enum(MODE_NAMES),
      })
      .strict()
      .refine((permissions) => modeRankOf(permissions.start) <= modeRankOf(permissions.highest), {
        message: 'the start mode is above the highest mode',
        path: ['start'],
      }),
    environment: names,
    rules: z
      .object({
        deny: names,
        ask: names,
        denyRead: paths,
      })
      .strict(),
    actors: z
      .object(Object.fromEntries(ACTOR_NAMES.map((name) => [name, actorSettingsSchema])) as Record<ActorName, typeof actorSettingsSchema>)
      .strict(),
  })
  .strict();

export type RunConfiguration = z.infer<typeof configurationSchema>;
export type ActorSettings = z.infer<typeof actorSettingsSchema>;
