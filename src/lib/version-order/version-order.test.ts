import { describe, expect, it } from 'vitest';
import { compareVersions, parseVersion, type Version, type VersionDifference, versionText } from './index.ts';

describe('version-order isolation', () => {
  it('takes the first version out of a printed line, or empty text without one', () => {
    const lines = ['tool 2.10.3 (build 4.5.6)', 'tool, no version'];

    const texts = lines.map(versionText);

    expect(texts).toEqual(['2.10.3', '']);
  });

  it('reads the three numbers of a version, or nothing without them', () => {
    const texts = ['v1.20.300-beta', '1.2'];

    const versions = texts.map(parseVersion);

    const expected: (Version | undefined)[] = [{ major: 1, minor: 20, patch: 300 }, undefined];
    expect(versions).toEqual(expected);
  });

  it('names the highest part that differs, and whether the first version is newer', () => {
    const have: Version = { major: 2, minor: 3, patch: 1 };
    const wanted: Version[] = [
      { major: 3, minor: 0, patch: 0 },
      { major: 2, minor: 1, patch: 9 },
      { major: 2, minor: 3, patch: 4 },
    ];

    const differences = wanted.map((want) => compareVersions(have, want));

    const expected: VersionDifference[] = [
      { part: 'major', newer: false },
      { part: 'minor', newer: true },
      { part: 'patch', newer: false },
    ];
    expect(differences).toEqual(expected);
  });

  it('finds no difference between equal versions', () => {
    const version: Version = { major: 1, minor: 2, patch: 3 };

    const difference = compareVersions(version, { ...version });

    expect(difference).toBeUndefined();
  });
});
