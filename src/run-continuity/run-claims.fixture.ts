import { type ClaimObjects, processObjects, type RunClaims, runClaims } from '#command-line/start-up';

export function standInObjects(): ClaimObjects {
  return processObjects();
}

export function standInClaims(stateFolder: string): RunClaims {
  return runClaims(standInObjects(), stateFolder);
}
