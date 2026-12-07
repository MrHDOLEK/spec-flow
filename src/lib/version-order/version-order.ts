const VERSION_PATTERN = /(\d+)\.(\d+)\.(\d+)/;

export type Version = { readonly major: number; readonly minor: number; readonly patch: number };

export type VersionDifference = { readonly part: 'major' | 'minor' | 'patch'; readonly newer: boolean };

export function versionText(text: string): string {
  return VERSION_PATTERN.exec(text)?.[0] ?? '';
}

export function parseVersion(text: string): Version | undefined {
  const match = VERSION_PATTERN.exec(text);
  if (!match) return undefined;
  const [, major, minor, patch] = match;
  return { major: Number(major), minor: Number(minor), patch: Number(patch) };
}

export function compareVersions(have: Version, want: Version): VersionDifference | undefined {
  if (have.major !== want.major) return { part: 'major', newer: have.major > want.major };
  if (have.minor !== want.minor) return { part: 'minor', newer: have.minor > want.minor };
  if (have.patch !== want.patch) return { part: 'patch', newer: have.patch > want.patch };
  return undefined;
}
