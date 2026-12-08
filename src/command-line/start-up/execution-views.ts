import type { ExecutionViewFactory } from '../../core/process-engine/api/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';

type FullViewOptions = { promptLine: boolean; redactor: Redactor };

export async function lineExecutionView(print: (line: string) => void): Promise<ExecutionViewFactory> {
  const { lineView } = await import('../../bridges/terminal-view/index.ts');
  return lineView(print);
}

export async function fullExecutionView(options: FullViewOptions): Promise<ExecutionViewFactory> {
  const { terminalView } = await import('../../run-view/terminal-view.ts');
  return terminalView(options);
}
