import { describe, expect, it } from 'vitest';
import { type BranchEnd, ONWARD } from './decided-loop.ts';
import { RoutedSteps, type StepRoutes } from './routed-steps.ts';

const ORDER = ['first', 'second', 'third'];

type Trail = { readonly taken: string[]; readonly held: string | undefined; readonly endsAt: string | undefined };

function endOf(end: string | undefined): BranchEnd<string> {
  return end === undefined ? ONWARD : { kind: 'ended', end };
}

function routes(trail: Trail, bound: string): StepRoutes<string, string> {
  return {
    held: async () => endOf(trail.held),
    route: async () => {
      const next = ORDER[trail.taken.length];
      return next === undefined ? { kind: 'ended' } : { kind: 'step', step: next };
    },
    within: (step) => ORDER.indexOf(step) <= ORDER.indexOf(bound),
    take: async (step) => {
      trail.taken.push(step);
      return endOf(step === trail.endsAt ? `ended at ${step}` : undefined);
    },
    ended: () => 'all taken',
    beyond: () => 'beyond the bound',
  };
}

function trailOf(parts: Partial<Trail> = {}): Trail {
  return { taken: [], held: undefined, endsAt: undefined, ...parts };
}

describe('routed steps', () => {
  it('takes each routed step once, in order, until the route ends', async () => {
    const trail = trailOf();

    const end = await new RoutedSteps(routes(trail, 'third')).steps();

    expect({ end, taken: trail.taken }).toEqual({ end: 'all taken', taken: ['first', 'second', 'third'] });
  });

  it('ends before a step beyond the bound, and does not take it', async () => {
    const trail = trailOf();

    const end = await new RoutedSteps(routes(trail, 'second')).steps();

    expect({ end, taken: trail.taken }).toEqual({ end: 'beyond the bound', taken: ['first', 'second'] });
  });

  it('a held end stops the routing before any step', async () => {
    const trail = trailOf({ held: 'held' });

    const end = await new RoutedSteps(routes(trail, 'third')).steps();

    expect({ end, taken: trail.taken }).toEqual({ end: 'held', taken: [] });
  });

  it('the end of a step ends the routing', async () => {
    const trail = trailOf({ endsAt: 'second' });

    const end = await new RoutedSteps(routes(trail, 'third')).steps();

    expect({ end, taken: trail.taken }).toEqual({ end: 'ended at second', taken: ['first', 'second'] });
  });
});
