import { describe, expect, it } from 'vitest';
import { actorSettingsSchema } from './spec-flow-settings.ts';

const ACTOR_BROWSER = actorSettingsSchema.shape.browser;

describe('actor settings', () => {
  it('actor settings: browser.hosts refuses the public web entry and keeps a listed host', () => {
    const refused = ACTOR_BROWSER.safeParse({ hosts: ['docs.example.com', '*'] });
    const listed = ACTOR_BROWSER.safeParse({ hosts: ['docs.example.com', 'localhost:5173'] });

    expect({ refused: refused.error?.issues.map((issue) => issue.message), listed: listed.success }).toEqual({
      refused: ["an actor's browser.hosts may not hold *: only research opens the public web"],
      listed: true,
    });
  });
});
