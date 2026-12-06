import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { lastLine, runTool } from './machine-context.ts';
import { done, type SetupPart, wanting } from './setup-part.ts';

export const PREVIEW_INSTALL = 'workflow/run-preview/install.sh';
const PREVIEW_MARKER = '.claude-mastra/.spec-run-preview';

export function previewPart(script: string | undefined): SetupPart {
  return {
    name: 'preview',
    check: (context) => {
      if (script === undefined) return done('none');
      const marker = join(context.home, PREVIEW_MARKER);
      return existsSync(marker) ? done(`built, ${marker}`) : wanting(`missing: ${marker}`);
    },
    install: (context, state) => {
      if (script === undefined) return state;
      const result = runTool(context, '/bin/bash', [script]);
      return result.code === 0 ? done(`built by ${script}`) : wanting(`${script} ended with ${result.code}: ${lastLine(result.output)}`);
    },
  };
}

export function previewScript(repository: string): string | undefined {
  const script = join(repository, PREVIEW_INSTALL);
  return existsSync(script) ? script : undefined;
}
