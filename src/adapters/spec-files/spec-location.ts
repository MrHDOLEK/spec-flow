import { readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import type { SpecFlowPorts } from '../../processes/spec-flow/io/index.ts';
import type { RepoPlace } from '../../processes/spec-flow/values/index.ts';
import { git, repoPlace } from '../version-history/index.ts';
import { fieldOf, linesOf } from './spec-file.ts';
import { isSpecFileOf, resolveSpec, specCheck, specFileIn, specOf, type Spec } from './spec-resolution.ts';

export type LocatedSpec = { ports: SpecFlowPorts; spec: Spec; closedText: string };

type ClosedSpec = { branch: string; file: string; text: string };

function branchesOf(repo: string): string[] {
  return git(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']).stdout.split('\n').filter(Boolean);
}

type Checkout = { path: string; branch: string };

function checkoutsOf(repo: string): Checkout[] {
  const checkouts: Checkout[] = [];
  for (const line of git(repo, ['worktree', 'list', '--porcelain']).stdout.split('\n')) {
    if (line.startsWith('worktree ')) checkouts.push({ path: line.slice('worktree '.length), branch: '' });
    const last = checkouts.at(-1);
    if (last && line.startsWith('branch refs/heads/')) last.branch = line.slice('branch refs/heads/'.length);
  }
  return checkouts;
}

export function checkoutHolding(repo: string, id: string): string | undefined {
  return checkoutsOf(repo).find((checkout) => {
    const file = specFileIn(join(checkout.path, 'docs', 'specs'), id);
    return file !== undefined && fieldOf(readFileSync(file, 'utf8'), 'branch') === checkout.branch;
  })?.path;
}

export function closedSpecOnBranch(place: RepoPlace, id: string): ClosedSpec | undefined {
  const folder = relative(place.repo, place.specRoot);
  const found = branchesOf(place.repo).flatMap((branch) =>
    git(place.repo, ['ls-tree', '--name-only', branch, `${folder}/`])
      .stdout.split('\n')
      .map((path) => basename(path))
      .filter((file) => isSpecFileOf(id, file))
      .map((file) => ({ branch, file, text: `${git(place.repo, ['show', `${branch}:${folder}/${file}`]).stdout}\n` }))
      .filter((closed) => fieldOf(closed.text, 'branch') === closed.branch && linesOf(closed.text).includes('status: done')),
  );
  return found.length === 1 ? found[0] : undefined;
}

export async function locateSpec(ports: SpecFlowPorts, id: string): Promise<LocatedSpec> {
  const here = async (at: SpecFlowPorts): Promise<LocatedSpec> => ({ ports: at, spec: await resolveSpec(at, id), closedText: '' });
  if (ports.place.specRootOverride || specFileIn(ports.place.specRoot, id)) return here(ports);
  const checkout = checkoutHolding(ports.place.repo, id);
  if (checkout && checkout !== ports.place.repo) return here({ ...ports, place: repoPlace(checkout) });
  const closed = closedSpecOnBranch(ports.place, id);
  if (!closed) return here(ports);
  await specCheck(ports);
  return { ports, spec: specOf(ports, join(ports.place.specRoot, closed.file), closed.text), closedText: closed.text };
}
