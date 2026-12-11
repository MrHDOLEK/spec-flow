import { xdgFolders } from '#lib/xdg-folders';
import { runStatePlaces } from '#processes/spec-flow/api';

export function runStateOf(env: NodeJS.ProcessEnv, home: string): ReturnType<typeof runStatePlaces> {
  return runStatePlaces(xdgFolders(env, home).state);
}
