import { z } from 'zod';
import { PATH_TOKENS } from './actor-profile.ts';
import { DECISION_KINDS } from './decision-kinds.ts';
import { operatorFlags } from './operator-flags.ts';
import { LANGUAGES } from './owner-language.ts';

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
  rules: z
    .object({
      deny: settingNames,
      ask: settingNames,
      denyRead: placedPaths,
    })
    .strict(),
  engine: z
    .object({
      operators: operatorFlags,
    })
    .strict(),
} as const satisfies SettingsShape;
