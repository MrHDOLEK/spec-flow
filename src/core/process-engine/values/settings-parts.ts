import { z } from 'zod';
import { PATH_TOKENS } from './agent-profile.ts';
import { DECISION_KINDS } from './decision-kinds.ts';
import { LANGUAGES } from './languages.ts';
import { MACHINE_SANDBOX_KINDS } from './runner-sandbox.ts';

export type SettingsShape = Readonly<Record<string, z.ZodType>>;

const PATH_TOKEN = /\{[^}]*\}/g;
const KNOWN_TOKENS: readonly string[] = PATH_TOKENS;

export const settingNames = z.array(z.string().min(1));

export const positiveWhole = z.number().int().positive();

const placedPath = z
  .string()
  .min(1)
  .superRefine((path, context) => {
    for (const [token] of path.matchAll(PATH_TOKEN)) {
      if (!KNOWN_TOKENS.includes(token)) context.addIssue({ code: 'custom', message: `unknown path token ${token}; known: ${PATH_TOKENS.join(', ')}` });
    }
  });

export const placedPaths = z.array(placedPath);

export const ENGINE_SETTINGS = {
  auto: z
    .object({
      waitFor: z.array(z.enum(DECISION_KINDS)),
    })
    .strict(),
  context: z
    .object({
      limitTokens: positiveWhole,
      windowTokens: positiveWhole,
      handOffGraceCalls: positiveWhole,
    })
    .strict(),
  language: z
    .object({
      owner: z.enum(LANGUAGES),
      record: z.enum(LANGUAGES),
      knowledge: z.enum(LANGUAGES),
    })
    .strict(),
  environment: settingNames,
  sandbox: z
    .object({
      kind: z.enum(MACHINE_SANDBOX_KINDS),
    })
    .strict(),
  rules: z
    .object({
      deny: settingNames,
      ask: settingNames,
      denyRead: placedPaths,
    })
    .strict(),
} as const satisfies SettingsShape;
