import { readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import type { FlowContext } from '../flow-record/flow-context.ts';
import { git, repoPlace, type RepoPlace } from '../flow-record/repo-place.ts';
import { fieldOf, linesOf } from '../flow-record/spec-file.ts';
import { isSpecFileOf, resolveSpec, specCheck, specFileIn, specOf, type Spec } from '../flow-record/spec-resolution.ts';

export type LocatedSpec = { ctx: FlowContext; spec: Spec; closedText: string };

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

export async function locateSpec(ctx: FlowContext, id: string): Promise<LocatedSpec> {
  const here = async (at: FlowContext): Promise<LocatedSpec> => ({ ctx: at, spec: await resolveSpec(at, id), closedText: '' });
  if (ctx.place.specRootOverride || specFileIn(ctx.place.specRoot, id)) return here(ctx);
  const checkout = checkoutHolding(ctx.place.repo, id);
  if (checkout && checkout !== ctx.place.repo) return here({ ...ctx, place: repoPlace(checkout) });
  const closed = closedSpecOnBranch(ctx.place, id);
  if (!closed) return here(ctx);
  await specCheck(ctx);
  return { ctx, spec: specOf(ctx, join(ctx.place.specRoot, closed.file), closed.text), closedText: closed.text };
}
