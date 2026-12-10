import { existsSync, readFileSync } from 'node:fs';

export type MachineSystem = 'macos' | 'linux' | 'wsl';

export const OSRELEASE_FILE = '/proc/sys/kernel/osrelease';

const MACOS_PLATFORM = 'darwin';
const WSL_MARK = /wsl/i;

export function machineSystem(platform: string, osreleaseFile: string): MachineSystem {
  if (platform === MACOS_PLATFORM) return 'macos';
  const osrelease = existsSync(osreleaseFile) ? readFileSync(osreleaseFile, 'utf8') : '';
  return WSL_MARK.test(osrelease) ? 'wsl' : 'linux';
}
