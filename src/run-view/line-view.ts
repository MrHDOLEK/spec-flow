import type { RunViewFactory } from '../core/process-engine/io/index.ts';

export function lineView(print: (line: string) => void): RunViewFactory {
  return () => ({
    show: (event) => {
      if (event.kind === 'line') print(event.line);
    },
    close: () => {},
  });
}
