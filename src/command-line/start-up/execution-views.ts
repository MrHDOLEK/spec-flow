import type { ExecutionViewFactory } from '#engine/api';
import type { Redactor } from '#lib/secret-redaction';

type FullViewOptions = { promptLine: boolean; redactor: Redactor };

export async function lineExecutionView(print: (line: string) => void): Promise<ExecutionViewFactory> {
  const { lineView } = await import('#bridges/terminal-view');
  return lineView(print);
}

export async function fullExecutionView(options: FullViewOptions): Promise<ExecutionViewFactory> {
  const { terminalView } = await import('#bridges/terminal-view');
  const { lineOrigin } = await import('#adapters/progress-log-file');
  return terminalView({ ...options, lineOrigin });
}
