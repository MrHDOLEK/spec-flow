import { badSpecId, isSpecId } from '../../processes/spec-flow/values/index.ts';
import { UsageError } from './cli-command.ts';

export function oneId(positionals: string[], command: string): string {
  const [id, ...rest] = positionals;
  if (!id || rest.length > 0) throw new UsageError(`${command} takes one spec ID`);
  return id;
}

export function formedId(id: string, command: string): string {
  if (!isSpecId(id)) throw new UsageError(`${command}: ${badSpecId(id)}`);
  return id;
}
