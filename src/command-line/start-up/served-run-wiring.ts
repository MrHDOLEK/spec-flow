import type { EngineResult } from '../../core/process-engine/api/index.ts';
import type { HostedHangupDecided, ServedExecutions } from '../../core/process-engine/runtime/index.ts';
import type { OpenedRun, RunMachine, RunWiring } from '../../processes/spec-flow/api/index.ts';

export function servedWiring<Machine extends RunMachine, Parts, Tracing>(
  served: ServedExecutions<OpenedRun<Machine, Tracing>, Parts, EngineResult>,
  base: RunWiring<Machine, Parts, Tracing>,
  decided?: HostedHangupDecided,
): RunWiring<Machine, Parts, Tracing> {
  return {
    ...base,
    specParts: (specId) => {
      const { channel, parts } = served.opening(specId);
      return { terminal: channel, parts };
    },
    progress: (specId) => served.progressOf(specId, base.progress(specId)),
    onOpen: (opened) => served.opened(opened, decided),
    hostReserved: (hostKey) => served.reserved(hostKey),
  };
}
