import type { HangupSignal } from '../../core/process-engine/runtime/index.ts';

const HANGUP_SIGNALS: readonly HangupSignal[] = ['SIGHUP', 'SIGTERM', 'SIGINT'];

export function installHangup(handler: (signal: HangupSignal) => Promise<void>): () => void {
  const listeners = HANGUP_SIGNALS.map((signal) => {
    const listener = () => void handler(signal);
    process.on(signal, listener);
    return { signal, listener };
  });
  return () => {
    for (const { signal, listener } of listeners) process.off(signal, listener);
  };
}
