import type { ExecutionViewFactory } from '#engine/io';

export function lineView(print: (line: string) => void): ExecutionViewFactory {
  return () => ({
    show: (event) => {
      if (event.kind === 'line') print(event.line);
    },
    close: () => {},
  });
}
