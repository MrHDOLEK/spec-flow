import type { EngineResult, ProcessEntryParts } from '#engine/api';
import type { SecretRedactor } from '#lib/secret-redaction';
import { runStatePlaces } from '#processes/spec-flow/api';
import { homeOf } from './home-folder.ts';
import { installHangup } from './process-signals.ts';
import { processEntry, type ProcessTable } from './process-table.ts';
import { runTerminal } from './process-wiring.root.ts';
import type { ClaimObjects } from './run-claims.ts';

export type ProcessRunPlace = {
  readonly objects: ClaimObjects;
  readonly redactor: SecretRedactor;
  readonly env: NodeJS.ProcessEnv;
  readonly print: (line: string) => void;
};

export async function runProcess(name: string, subject: string, place: ProcessRunPlace, table?: ProcessTable): Promise<EngineResult> {
  const entry = await processEntry(name, { env: place.env, redactor: place.redactor }, table);
  const { DatabaseExecutionStores, preparedStateFolder } = await import('#adapters/execution-store-database');
  const { objects, redactor } = place;
  const places = runStatePlaces(homeOf(place.env));
  const human = await runTerminal(redactor);
  const stop = new AbortController();
  const uninstall = installHangup(async (signal) => stop.abort(signal));
  try {
    const stateFolder = preparedStateFolder(places.folder);
    const stores = new DatabaseExecutionStores({ url: places.storeUrl, redactor, clock: objects.clock });
    try {
      const parts: ProcessEntryParts = { stores, registry: objects.registry, locks: objects.locks, clock: objects.clock, ownPid: process.pid, stateFolder, human, print: place.print, signal: stop.signal };
      return await entry(subject, parts);
    } finally {
      stores.close();
    }
  } finally {
    uninstall();
    human.close();
  }
}
