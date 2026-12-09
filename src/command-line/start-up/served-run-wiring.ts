import type { EngineResult } from '#engine/api';
import type { HostedHangupDecided, ServedExecutions } from '#engine/runtime';
import type { OpenedRun, RunMachine, RunWiring } from '#processes/spec-flow/api';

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
