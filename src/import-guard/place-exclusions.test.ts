import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { placeExclusions } from './place-exclusions.ts';

function exclusionFolder(exclusion: object): string {
  const folder = mkdtempSync(join(tmpdir(), 'place-exclusions-'));
  writeFileSync(join(folder, 'sample.json'), JSON.stringify(exclusion));
  return folder;
}

const KEPT = { place: 'src/mastra', checks: [15], reason: 'a sample' };

describe('place exclusions', () => {
  it.each(['0', '8', '13', '13a', '13d', '14'])('an exclusion can end in slice %s', (slice) => {
    const folder = exclusionFolder({ ...KEPT, endsInSlice: slice });

    const exclusions = placeExclusions(folder);

    expect(exclusions.map((exclusion) => exclusion.endsInSlice)).toEqual([slice]);
  });

  it('an exclusion that names no mapped place is refused', () => {
    const folder = exclusionFolder({ ...KEPT, place: 'src/mastra/index.test.ts', endsInSlice: '13' });

    expect(() => placeExclusions(folder)).toThrow('src/mastra/index.test.ts is not a place of the boundary map');
  });

  it.each(['15', '13e', 'never', '', '8 or 9'])('an exclusion that ends in slice "%s" is refused', (slice) => {
    const folder = exclusionFolder({ ...KEPT, endsInSlice: slice });

    expect(() => placeExclusions(folder)).toThrow('is not a slice');
  });

  it('a missing exclusion folder holds no exclusion', () => {
    const folder = join(mkdtempSync(join(tmpdir(), 'place-exclusions-')), 'missing');

    const exclusions = placeExclusions(folder);

    expect(exclusions).toEqual([]);
  });
});

describe('no place exclusions', () => {
  it('the repository keeps no exclusion file', () => {
    const exclusions = placeExclusions();

    expect(exclusions).toEqual([]);
  });
});
