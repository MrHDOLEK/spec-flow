import type { KeyedParts, ProcessDefinition } from '#engine/api';
import { ExecutionScope, RecordedAppend } from '#engine/runtime';
import type { RunMachine } from '../io/index.ts';
import { RunControl, type RunControlDeps } from '../operators/index.ts';
import type { RunSnapshot, SpecPlace, SpecTraits, WrittenLine } from '../values/index.ts';
import { processRulesOf } from './process-rules-of.ts';

type ScopedControlParts<Machine extends RunMachine> = Omit<RunControlDeps<Machine>, 'rules' | 'lineClaims'> & {
  readonly definition: ProcessDefinition<SpecPlace, SpecTraits>;
  readonly keyedParts: KeyedParts;
  save(snapshot: RunSnapshot): Promise<void>;
};

export function scopedRunControl<Machine extends RunMachine>(parts: ScopedControlParts<Machine>, opened: RunSnapshot | ExecutionScope<RunSnapshot>): RunControl<Machine> {
  const { definition, keyedParts, save, ...deps } = parts;
  const scope = opened instanceof ExecutionScope ? opened : new ExecutionScope(opened, save);
  return new RunControl<Machine>(
    {
      ...deps,
      rules: processRulesOf(definition, keyedParts),
      lineClaims: (claimed) => {
        const appended = new RecordedAppend<WrittenLine>({ lines: { claim: claimed.claim, withdraw: claimed.withdraw }, save: claimed.save });
        return (note, write) => appended.append(note, write);
      },
    },
    scope,
  );
}
