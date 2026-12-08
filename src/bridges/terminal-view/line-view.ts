import type { ExecutionViewFactory } from '../../core/process-engine/io/index.ts';

export function lineView(print: (line: string) => void): ExecutionViewFactory {
  return () => ({
    show: (event) => {
      if (event.kind === 'line') print(event.line);
    },
    close: () => {},
  });
}
