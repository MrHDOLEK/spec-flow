import { describe, expect, it } from 'vitest';
import { type XdgFolders, xdgFolders } from './index.ts';

describe('xdg folders', () => {
  it('gives the default roots under the home with no variable set', () => {
    const env = {};

    const folders = xdgFolders(env, '/home/someone');

    const expected: XdgFolders = {
      configuration: '/home/someone/.config',
      state: '/home/someone/.local/state',
      cache: '/home/someone/.cache',
      data: '/home/someone/.local/share',
    };
    expect(folders).toEqual(expected);
  });

  it('takes each absolute variable as its root', () => {
    const env = { XDG_CONFIG_HOME: '/x/c', XDG_STATE_HOME: '/x/s', XDG_CACHE_HOME: '/x/k', XDG_DATA_HOME: '/x/d' };

    const folders = xdgFolders(env, '/home/someone');

    const expected: XdgFolders = { configuration: '/x/c', state: '/x/s', cache: '/x/k', data: '/x/d' };
    expect(folders).toEqual(expected);
  });

  it('gives the default for an empty value and ignores a relative one', () => {
    const env = { XDG_CONFIG_HOME: '', XDG_STATE_HOME: 'relative/state', XDG_CACHE_HOME: './cache', XDG_DATA_HOME: '~/data' };

    const folders = xdgFolders(env, '/home/someone');

    const expected: XdgFolders = {
      configuration: '/home/someone/.config',
      state: '/home/someone/.local/state',
      cache: '/home/someone/.cache',
      data: '/home/someone/.local/share',
    };
    expect(folders).toEqual(expected);
  });
});
