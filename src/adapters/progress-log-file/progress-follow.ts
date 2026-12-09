import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';

export type FollowOptions = {
  path: string;
  print: (line: string) => void;
  signal: AbortSignal;
  lines: number;
  pollMs: number;
  keep?: (line: string) => boolean;
  earlier?: (line: string) => void;
};

const CHUNK_BYTES = 64 * 1024;

function readBytes(path: string, start: number, end: number): string {
  const descriptor = openSync(path, 'r');
  try {
    const chunks: Buffer[] = [];
    let position = start;
    while (position < end) {
      const buffer = Buffer.alloc(Math.min(CHUNK_BYTES, end - position));
      const read = readSync(descriptor, buffer, 0, buffer.length, position);
      if (read === 0) break;
      chunks.push(buffer.subarray(0, read));
      position += read;
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    closeSync(descriptor);
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

function fileSize(path: string): number | undefined {
  return existsSync(path) ? statSync(path).size : undefined;
}

export async function followProgress(options: FollowOptions): Promise<void> {
  let offset = 0;
  let rest = '';
  let first = true;
  while (!options.signal.aborted) {
    const size = fileSize(options.path);
    if (size !== undefined && size < offset) {
      offset = 0;
      rest = '';
    }
    if (size !== undefined && size > offset) {
      const parts = (rest + readBytes(options.path, offset, size)).split('\n');
      offset = size;
      rest = parts.pop() ?? '';
      const kept = options.keep ? parts.filter(options.keep) : parts;
      const shown = first ? kept.slice(-options.lines) : kept;
      if (first) for (const line of kept.slice(0, kept.length - shown.length)) options.earlier?.(line);
      for (const line of shown) options.print(line);
    }
    if (size !== undefined) first = false;
    await pause(options.pollMs, options.signal);
  }
}
