import { realpathSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { configurationSchema } from './configuration-schema.ts';
import { installPath } from '../../lib/install-root/index.ts';

export const SCHEMA_FILE = installPath('config', 'schema.json');

export function schemaText(): string {
  return `${JSON.stringify(z.toJSONSchema(configurationSchema), null, 2)}\n`;
}

function calledDirectly(): boolean {
  const script = process.argv[1];
  return script !== undefined && realpathSync(script) === realpathSync(import.meta.filename);
}

if (calledDirectly()) writeFileSync(SCHEMA_FILE, schemaText());
