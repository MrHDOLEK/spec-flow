import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SecretRedactor } from '#lib/secret-redaction';
import { ProgressPrinter, progressLogPath } from '#adapters/progress-log-file';
import { RunPrinters } from './run-printers.ts';
import { type RouteTarget, StderrRoute, type StderrStream, VIEW_STAGE } from './stderr-route.ts';

const WARNING = '(node:7) Warning: a library line';
const OWN = 'spec-run: the installed claude is 2.1.3, the SDK expects 2.1.4';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type SeenStream = StderrStream & { readonly written: string[] };

function seenStream(): SeenStream {
  const written: string[] = [];
  return {
    written,
    write(chunk: string | Uint8Array): boolean {
      written.push(String(chunk));
      return true;
    },
  };
}

function seenTarget(): RouteTarget & { readonly logs: string[]; readonly shown: string[] } {
  const logs: string[] = [];
  const shown: string[] = [];
  return { logs, shown, logged: (line) => logs.push(line), show: (line) => shown.push(line) };
}

describe('stderr route', () => {
  it('stderr route: while a view shows, another stderr write becomes one logged line and never reaches the screen', () => {
    const stream = seenStream();
    const target = seenTarget();
    const route = new StderrRoute(stream);
    route.open(target);

    stream.write(`${WARNING}\n`);
    stream.write(Buffer.from('(Use `node --trace-warnings ...` to show where)\n'));

    expect(stream.written).toEqual([]);
    expect(target.logs).toEqual([WARNING, '(Use `node --trace-warnings ...` to show where)']);
    expect(target.shown).toEqual([]);
  });

  it("stderr route: spec-run's own line shows in the view and is not logged", () => {
    const stream = seenStream();
    const target = seenTarget();
    const route = new StderrRoute(stream);
    route.open(target);

    route.own(OWN);

    expect(target.shown).toEqual([OWN]);
    expect(target.logs).toEqual([]);
    expect(stream.written).toEqual([]);
  });

  it('stderr route: a printed line shows in the open view, and with no view open it goes to its own stream', () => {
    const stream = seenStream();
    const target = seenTarget();
    const route = new StderrRoute(stream);
    const view = route.routedView(target);
    const printed: string[] = [];

    view.opened();
    route.printed(OWN, (line) => printed.push(line));
    view.closed();
    route.printed(WARNING, (line) => printed.push(line));

    expect({ shown: target.shown, printed, stderr: stream.written }).toEqual({ shown: [OWN], printed: [WARNING], stderr: [] });
  });

  it("stderr route: with no view open, spec-run's own line and every other write go to stderr as today", () => {
    const stream = seenStream();
    const route = new StderrRoute(stream);

    route.own(OWN);
    stream.write(`${WARNING}\n`);

    expect(stream.written).toEqual([`${OWN}\n`, `${WARNING}\n`]);
  });

  it('stderr route: the view opens the route when it shows, and its end gives stderr back', () => {
    const stream = seenStream();
    const target = seenTarget();
    const route = new StderrRoute(stream);
    const view = route.routedView(target);

    view.opened();
    stream.write(`${WARNING}\n`);
    view.closed();
    stream.write(`${WARNING}\n`);
    route.own(OWN);

    expect(target.logs).toEqual([WARNING]);
    expect(stream.written).toEqual([`${WARNING}\n`, `${OWN}\n`]);
  });

  it("stderr route: the run printers keep a routed line in the open spec's progress log as a log: line of stage view", () => {
    const home = mkdtempSync(join(tmpdir(), 'spec-run-route-'));
    folders.push(home);
    const path = progressLogPath(join(home, '.local', 'state', 'spec-run'), 'ZZ-4');
    const printers = new RunPrinters();
    printers.kept('ZZ-4', new ProgressPrinter({ logPath: path, print: () => {}, redactor: new SecretRedactor() }));
    const stream = seenStream();
    const route = new StderrRoute(stream);
    route.open({ logged: (line) => printers.loggedInEach(VIEW_STAGE, line), show: () => {} });

    stream.write(`${WARNING}\n`);

    const lines = existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n') : [];
    expect(lines.map((line) => line.replace(/^\S+ \S+ /, ''))).toEqual([`view -: log: ${WARNING}`]);
  });
});
