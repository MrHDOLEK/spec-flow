import { realpathSync } from 'node:fs';

export type SeatbeltPaths = { readOnly?: boolean | undefined; readWritePaths: readonly string[]; denyWritePaths: readonly string[] };

export const KEYCHAIN_SERVICES = ['com.apple.securityd.xpc', 'com.apple.SecurityServer'];

const MACH_SERVICES = [
  'com.apple.distributed_notifications@Uv3',
  'com.apple.logd',
  'com.apple.system.logger',
  'com.apple.system.notification_center',
  'com.apple.system.opendirectoryd.libinfo',
  'com.apple.system.opendirectoryd.membership',
  'com.apple.bsd.dirhelper',
  'com.apple.trustd.agent',
];

const DEVICES = ['/dev/null', '/dev/zero', '/dev/random', '/dev/urandom', '/dev/tty'];
const TEMP_FOLDERS = ['/private/tmp', '/var/folders', '/private/var/folders'];

function quotedPath(path: string): string {
  return JSON.stringify(path);
}

function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function workspaceWrites(workspace: string, readOnly: boolean): string[] {
  if (!readOnly) return [`(allow file-write* (subpath ${quotedPath(workspace)}))`, ...TEMP_FOLDERS.map((folder) => `(allow file-write* (subpath ${quotedPath(folder)}))`)];
  return TEMP_FOLDERS.map((folder) => `(allow file-write* (require-all (subpath ${quotedPath(folder)}) (require-not (subpath ${quotedPath(workspace)}))))`);
}

export function runSeatbeltProfile(workspace: string, paths: SeatbeltPaths): string {
  return [
    '(version 1)',
    '(deny default (with message "mastra-sandbox"))',
    '',
    '; Process permissions',
    '(allow process-exec)',
    '(allow process-fork)',
    '(allow process-info* (target same-sandbox))',
    '(allow signal (target same-sandbox))',
    '',
    '; Mach IPC',
    '(allow mach-lookup',
    ...MACH_SERVICES.map((service) => `  (global-name "${service}")`),
    ')',
    '',
    '; IPC',
    '(allow ipc-posix-shm)',
    '(allow ipc-posix-sem)',
    '',
    '; User preferences',
    '(allow user-preference-read)',
    '',
    '; sysctl',
    '(allow sysctl-read)',
    '',
    '; Device files',
    ...DEVICES.flatMap((device) => [`(allow file-ioctl (literal "${device}"))`, `(allow file-write-data (literal "${device}"))`]),
    '',
    '; File read access (allow all - macOS sandbox limitation)',
    '(allow file-read*)',
    '',
    '; File write access (restricted to workspace and temp)',
    ...workspaceWrites(canonical(workspace), paths.readOnly === true),
    ...paths.readWritePaths.map((path) => `(allow file-write* (subpath ${quotedPath(canonical(path))}))`),
    ...paths.denyWritePaths.map((path) => `(deny file-write* (subpath ${quotedPath(canonical(path))}))`),
    '',
    '; Network',
    '(deny network* (with message "mastra-sandbox-network"))',
  ].join('\n');
}
