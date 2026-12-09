import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INSTALL_ROOT, installPath } from './index.ts';

describe('install-root isolation', () => {
  it('the install root is the folder that holds this library', () => {
    const ownFolder = join(INSTALL_ROOT, 'src', 'lib', 'install-root');

    expect(ownFolder).toBe(import.meta.dirname);
  });

  it('a path under the install root names a file of the install', () => {
    const manifest = installPath('package.json');

    expect(existsSync(manifest)).toBe(true);
  });
});
