import { resolve } from 'node:path';

export function homePlace(path: string, home: string): string {
  if (path === '~') return resolve(home);
  if (path.startsWith('~/')) return resolve(home, path.slice(2));
  return resolve(home, path);
}
