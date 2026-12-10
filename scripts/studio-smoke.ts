import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { INSTALL_ROOT } from '#lib/install-root';
import { programGroups, type StartedProgram } from '#lib/spawned-programs';
import { xdgFolders } from '#lib/xdg-folders';
import { standInPlacesText, withoutPlaceVariables } from '#adapters/settings-files/machine-places.fixture.ts';

const WORKFLOW = 'specRun';
const HOST = '127.0.0.1';
const DEADLINE_MS = 150_000;
const LOOK_EVERY_MS = 1_000;
const ASK_TIMEOUT_MS = 5_000;
const GRACE_MS = 5_000;
const TAIL_LINES = 8;
const TOKEN_NAME = 'SPEC_RUN_STUDIO_TOKEN';
const PRIVATE_FILE = 0o600;

type Outcome = { readonly listed: boolean; readonly line: string };

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, HOST, () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function preparedHome(token: string): string {
  const home = mkdtempSync(join(tmpdir(), 'studio-smoke-'));
  const settings = join(xdgFolders({}, home).configuration, 'spec-run');
  const notes = join(home, 'notes');
  for (const folder of [settings, notes]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(settings, 'config.yaml'), `secrets:\n  source: file\n${standInPlacesText(home, notes)}`);
  writeFileSync(join(settings, 'configure.env'), `${TOKEN_NAME}=${token}\n`, { mode: PRIVATE_FILE });
  return home;
}

function outputTail(child: ChildProcess): () => string {
  const lines: string[] = [];
  const keep = (chunk: Buffer) => {
    lines.push(...chunk.toString('utf8').split('\n').filter((line) => line.trim() !== ''));
    lines.splice(0, Math.max(0, lines.length - TAIL_LINES));
  };
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);
  return () => lines.join('\n');
}

function exitWatch(child: ChildProcess): () => number | undefined {
  let code: number | undefined;
  child.once('exit', (exitCode, signal) => {
    code = exitCode ?? (signal === null ? 1 : 128);
  });
  return () => code;
}

async function listedWorkflows(port: number, token: string): Promise<string[] | undefined> {
  try {
    const answer = await fetch(`http://${HOST}:${port}/api/workflows?partial=true`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(ASK_TIMEOUT_MS) });
    if (!answer.ok) return undefined;
    const body: unknown = await answer.json();
    if (typeof body !== 'object' || body === null) return undefined;
    return Object.values(body).flatMap((info: unknown) => (typeof info === 'object' && info !== null && 'name' in info && typeof info.name === 'string' ? [info.name] : []));
  } catch {
    return undefined;
  }
}

async function watchedServer(server: StartedProgram<ChildProcess>, port: number, token: string, started: number): Promise<Outcome> {
  const tail = outputTail(server.child);
  const exited = exitWatch(server.child);
  const seconds = () => Math.round((performance.now() - started) / 1_000);
  while (performance.now() - started < DEADLINE_MS) {
    const code = exited();
    if (code !== undefined) return { listed: false, line: `studio-smoke: the server exited with code ${code} after ${seconds()} s before it listed ${WORKFLOW}\n${tail()}` };
    const names = await listedWorkflows(port, token);
    if (names?.includes(WORKFLOW)) return { listed: true, line: `studio-smoke: ${WORKFLOW} listed on port ${port} after ${seconds()} s` };
    if (names !== undefined) return { listed: false, line: `studio-smoke: the server on port ${port} lists ${names.join(', ') || 'no workflow'}, not ${WORKFLOW}` };
    await pause(LOOK_EVERY_MS);
  }
  return { listed: false, line: `studio-smoke: ${WORKFLOW} not listed on port ${port} within ${DEADLINE_MS / 1_000} s\n${tail()}` };
}

async function smoke(): Promise<boolean> {
  const token = randomBytes(24).toString('hex');
  const home = preparedHome(token);
  const programs = programGroups();
  const cleanUp = async () => {
    await programs.endAll(GRACE_MS);
    rmSync(home, { recursive: true, force: true });
  };
  const stopped = async () => {
    await cleanUp();
    process.exit(1);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, stopped);
  try {
    const port = await freePort();
    const env: NodeJS.ProcessEnv = { ...withoutPlaceVariables(process.env), HOME: home, PORT: String(port), SPEC_RUN_REPOSITORY: INSTALL_ROOT, MASTRA_TELEMETRY_DISABLED: '1' };
    const server = programs.start({ command: 'npm', args: ['run', 'studio'], cwd: INSTALL_ROOT, env });
    const outcome = await watchedServer(server, port, token, performance.now());
    process.stdout.write(`${outcome.line}\n`);
    return outcome.listed;
  } finally {
    await cleanUp();
  }
}

process.exitCode = (await smoke()) ? 0 : 1;
