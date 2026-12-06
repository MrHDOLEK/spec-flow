import { randomBytes } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DockerSandbox, type DockerSandboxOptions } from '@mastra/docker';
import { errorText } from '../error-text/error-text.ts';
import type { Environment } from '../flow-contracts/actor-environment.ts';
import type { AgentPlaces } from './local-agent-sandbox.ts';

export const DOCKER_IMAGE = 'debian:trixie-slim@sha256:62bd423aeee912639ca8ee681c2b762cb3e25137e0a92b20be455898a9f034ad';
export const PROBE_PREFIX = '.spec-run-probe-';

const PROBE_MOUNT = '/spec-run-probe';
const CONTAINER_HOME = '/tmp';
const HOST_PLACE_VARIABLES: ReadonlySet<string> = new Set(['HOME', 'TMPDIR']);

type DockerMount = NonNullable<DockerSandboxOptions['mounts']>[number];

export type DockerConnection = { options: NonNullable<DockerSandboxOptions['dockerOptions']>; remote: boolean };

export type WorktreeProbe = (worktree: string, fileName: string) => Promise<string | undefined>;

export function dockerConnection(host: string | undefined): DockerConnection | { refused: string } {
  if (host === undefined || host === '') return { options: {}, remote: false };
  let url: URL;
  try {
    url = new URL(host);
  } catch {
    return { refused: `docker.host ${host} is not a URL` };
  }
  if (url.protocol === 'unix:') return { options: { socketPath: url.pathname }, remote: false };
  const port = url.port === '' ? undefined : Number(url.port);
  if (url.protocol === 'ssh:') return { options: { protocol: 'ssh', host: url.hostname, ...(port ? { port } : {}), ...(url.username ? { username: url.username } : {}) }, remote: true };
  if (url.protocol === 'tcp:') return { options: { protocol: 'http', host: url.hostname, ...(port ? { port } : {}) }, remote: true };
  return { refused: `docker.host ${host}: unix://, ssh:// or tcp://` };
}

export async function dockerProbeRefusal(worktree: string, probe: WorktreeProbe): Promise<string | undefined> {
  const fileName = `${PROBE_PREFIX}${randomBytes(6).toString('hex')}`;
  const value = randomBytes(16).toString('hex');
  const file = join(worktree, fileName);
  writeFileSync(file, value, { mode: 0o600 });
  try {
    const seen = await probe(worktree, fileName);
    return seen?.trim() === value ? undefined : `the Docker host does not see ${worktree}`;
  } catch (error) {
    return `the Docker host does not see ${worktree}: ${errorText(error)}`;
  } finally {
    rmSync(file, { force: true });
  }
}

export function containerProbe(connection: DockerConnection): WorktreeProbe {
  return async (worktree, fileName) => {
    const probe = new DockerSandbox({
      image: DOCKER_IMAGE,
      mounts: [{ type: 'bind', source: worktree, target: PROBE_MOUNT, readOnly: true }],
      network: 'none',
      dockerOptions: connection.options,
    });
    try {
      await probe.start();
      const read = await probe.executeCommand?.('cat', [`${PROBE_MOUNT}/${fileName}`]);
      return read?.success ? read.stdout : undefined;
    } finally {
      await probe.destroy();
    }
  };
}

function containerEnvironment(env: Environment): Record<string, string> {
  const kept = Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && !HOST_PLACE_VARIABLES.has(entry[0]));
  return { ...Object.fromEntries(kept), HOME: CONTAINER_HOME };
}

export function dockerMounts(places: AgentPlaces): DockerMount[] {
  const worktree = resolve(places.worktree);
  const gitPaths = [...new Set([join(worktree, '.git'), resolve(places.gitFolder)])];
  const writes = new Set(places.writes.filter((path) => existsSync(path)).map((path) => resolve(path)));
  const otherWrites = [...writes].filter((path) => path !== worktree && !gitPaths.includes(path));
  return [
    { type: 'bind', source: worktree, target: worktree, ...(writes.has(worktree) ? {} : { readOnly: true }) },
    ...otherWrites.map((path): DockerMount => ({ type: 'bind', source: path, target: path })),
    ...gitPaths.map((path): DockerMount => ({ type: 'bind', source: path, target: path, readOnly: true })),
  ];
}

export function dockerAgentSandbox(places: AgentPlaces, env: Environment, connection: DockerConnection): DockerSandbox {
  return new DockerSandbox({
    image: DOCKER_IMAGE,
    mounts: dockerMounts(places),
    network: 'none',
    env: containerEnvironment(env),
    workingDir: places.worktree,
    dockerOptions: connection.options,
  });
}
