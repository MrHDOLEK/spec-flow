import { existsSync } from 'node:fs';
import { lastLine, type MachineContext, runTool } from './machine-context.ts';
import { done, type PartState, type SetupPart, wanting } from './setup-part.ts';

const BROWSER = 'chromium';
const INSTALL_LOCATION = /^\s*Install location:\s*(\S.*)$/;

function installerMissing(context: MachineContext): PartState {
  return wanting(`no playwright-core at ${context.browserInstaller}; run npm ci, then spec-run install again`);
}

type Locations = { readonly locations: readonly string[] } | { readonly failed: PartState };

function installLocations(context: MachineContext): Locations {
  const listed = runTool(context, context.browserInstaller, ['install', '--dry-run', BROWSER]);
  if (listed.code !== 0) return { failed: wanting(`playwright-core install --dry-run ended with ${listed.code}: ${lastLine(listed.output)}`) };
  const locations = listed.output.split('\n').flatMap((line) => INSTALL_LOCATION.exec(line)?.[1]?.trim() ?? []);
  return locations.length > 0 ? { locations } : { failed: wanting('playwright-core install --dry-run named no install location') };
}

function installed(context: MachineContext): PartState {
  if (!existsSync(context.browserInstaller)) return installerMissing(context);
  const listed = installLocations(context);
  if ('failed' in listed) return listed.failed;
  const missing = listed.locations.find((location) => !existsSync(location));
  return missing === undefined ? done(`installed in ${listed.locations[0]}`) : wanting(`missing: ${missing}`);
}

export const browserPart: SetupPart = {
  name: 'browser',
  check: installed,
  install: (context, found) => {
    if (found.ok || !existsSync(context.browserInstaller)) return found;
    const result = runTool(context, context.browserInstaller, ['install', BROWSER]);
    if (result.code !== 0) return wanting(`playwright-core install ${BROWSER} ended with ${result.code}: ${lastLine(result.output)}`);
    return installed(context);
  },
};
