import { readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import type { SpecFlowPorts } from '#processes/spec-flow/io';
import { type RepoPlace, type Spec, fieldOf, linesOf, repoPlaceAt } from '#processes/spec-flow/values';
import { isSpecFileOf, resolveSpec, specCheck, specFileIn, specOf } from './spec-resolution.ts';

const NO_BRANCH = '-';

export type LocatedSpec = { ports: SpecFlowPorts; spec: Spec; closedText: string };

type ClosedSpec = { branch: string; file: string; text: string };

async function checkoutHolding(ports: SpecFlowPorts, id: string): Promise<string | undefined> {
  for (const checkout of await ports.history.workingCopies(ports.place.repo)) {
    const file = specFileIn(join(checkout.path, 'docs', 'specs'), id);
    if (file !== undefined && fieldOf(readFileSync(file, 'utf8'), 'branch') === (checkout.branch ?? '')) return checkout.path;
  }
  return undefined;
}

async function closedOn(ports: SpecFlowPorts, branch: string, id: string): Promise<ClosedSpec[]> {
  const { repo, specRoot } = ports.place;
  const folder = relative(repo, specRoot);
  const closed: ClosedSpec[] = [];
  for (const file of (await ports.history.filesAt(repo, branch, folder)).map((path) => basename(path)).filter((name) => isSpecFileOf(id, name))) {
    const text = `${(await ports.history.fileAt(repo, branch, `${folder}/${file}`)) ?? ''}\n`;
    if (fieldOf(text, 'branch') === branch && linesOf(text).includes('status: done')) closed.push({ branch, file, text });
  }
  return closed;
}

async function closedSpecOnBranch(ports: SpecFlowPorts, id: string): Promise<ClosedSpec | undefined> {
  const found: ClosedSpec[] = [];
  for (const branch of await ports.history.branches(ports.place.repo)) found.push(...(await closedOn(ports, branch, id)));
  return found.length === 1 ? found[0] : undefined;
}

async function placeOfCheckout(ports: SpecFlowPorts, checkout: string): Promise<RepoPlace> {
  const place = await ports.history.placeOf(checkout);
  return repoPlaceAt(place?.top ?? checkout, place?.branch ?? NO_BRANCH);
}

export async function specKnown(ports: SpecFlowPorts, id: string): Promise<boolean> {
  if (specFileIn(ports.place.specRoot, id) !== undefined) return true;
  return (await checkoutHolding(ports, id)) !== undefined || (await closedSpecOnBranch(ports, id)) !== undefined;
}

export async function checkoutPortsOf(ports: SpecFlowPorts, id: string): Promise<SpecFlowPorts | undefined> {
  if (ports.place.specRootOverride || specFileIn(ports.place.specRoot, id)) return ports;
  const checkout = await checkoutHolding(ports, id);
  return checkout && checkout !== ports.place.repo ? { ...ports, place: await placeOfCheckout(ports, checkout) } : undefined;
}

export async function locateSpec(ports: SpecFlowPorts, id: string): Promise<LocatedSpec> {
  const here = async (at: SpecFlowPorts): Promise<LocatedSpec> => ({ ports: at, spec: await resolveSpec(at, id), closedText: '' });
  const open = await checkoutPortsOf(ports, id);
  if (open) return here(open);
  const closed = await closedSpecOnBranch(ports, id);
  if (!closed) return here(ports);
  await specCheck(ports);
  return { ports, spec: specOf(ports, join(ports.place.specRoot, closed.file), closed.text), closedText: closed.text };
}
