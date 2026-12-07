import { describe, expect, it } from 'vitest';
import { childEnvironment } from './index.ts';

const PARENT = { HOME: '/home/a', PATH: '/bin', KEY: 'secret', LANG: 'C' };

describe('child-environment isolation', () => {
  it('without an allow list, passes every variable but the stripped ones', () => {
    const strip = ['KEY'];

    const child = childEnvironment(PARENT, undefined, strip);

    expect(child).toEqual({ HOME: '/home/a', PATH: '/bin', LANG: 'C' });
  });

  it('with an allow list, passes only the allowed variables, and a stripped one stays out', () => {
    const allow = ['PATH', 'KEY', 'MISSING'];

    const child = childEnvironment(PARENT, allow, ['KEY']);

    expect(child).toEqual({ PATH: '/bin' });
  });
});
