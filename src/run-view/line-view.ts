import type { RunViewFactory } from '../flow-contracts/run-view.ts';

export function lineView(print: (line: string) => void): RunViewFactory {
  return () => ({
    show: (event) => {
      if (event.kind === 'line') print(event.line);
    },
    close: () => {},
  });
}
