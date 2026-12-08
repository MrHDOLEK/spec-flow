import { describe, expectTypeOf, it } from 'vitest';
import type { ActorProfile } from '../../core/process-engine/values/index.ts';
import type { ActorSettings } from './configuration-schema.ts';

describe('config schema', () => {
  it('config: the zod schema of an actor and the profile type hold the same fields', () => {
    expectTypeOf<ActorSettings>().toEqualTypeOf<Omit<ActorProfile, 'actor' | 'slice'>>();
  });
});
