import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { BOARD, type FlowContext } from './flow-context.ts';
import { FlowFailure } from './flow-failure.ts';
import { fieldOf, frontmatterHas, linesOf, mapFrontmatter, readSpecLines, writeSpecLines } from './spec-file.ts';

export type Spec = {
  id: string;
  title: string;
  name: string;
  path: string;
  ticketFolder: string;
  index: string;
  mode: string;
  auto: boolean;
  extra: string;
};

export const INDEX_MARKER = /^(id|ticket): /m;
export const SPEC_CARD = '<!-- spec-card -->';

export async function specCheck(ctx: FlowContext): Promise<void> {
  if (/^## Backlog/m.test(await ctx.vault.run('read', { path: BOARD }))) return;
  throw new FlowFailure(
    `Obsidian is not running, or vault ${ctx.vaultName} has no board: open Obsidian, then spec-run board init`,
  );
}

export function hook(specRoot: string): string {
  const readme = join(specRoot, 'README.md');
  if (!existsSync(readme)) return '';
  const lines = linesOf(readFileSync(readme, 'utf8'));
  const start = lines.findIndex((line) => line.startsWith('## Project hook'));
  return start < 0 ? '' : lines.slice(start).join('\n');
}

function filesIn(folder: string): string[] {
  try {
    return readdirSync(folder)
      .map((entry) => join(folder, entry))
      .filter((path) => statSync(path).isFile())
      .sort();
  } catch {
    return [];
  }
}

export function markdownFilesUnder(folder: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(folder).sort();
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const path = join(folder, entry);
    if (statSync(path).isDirectory()) return markdownFilesUnder(path);
    return entry.endsWith('.md') ? [path] : [];
  });
}

export function specCards(specRoot: string): string[] {
  return markdownFilesUnder(specRoot).filter((path) => linesOf(readFileSync(path, 'utf8')).includes(SPEC_CARD));
}

export function isSpecFileOf(id: string, name: string): boolean {
  return name.startsWith(`${id}-`) && name.endsWith('.md') && !name.endsWith('.contract.md') && !name.endsWith('.architecture.md');
}

export function specFileIn(specRoot: string, id: string): string | undefined {
  return filesIn(specRoot).find((path) => isSpecFileOf(id, basename(path)));
}

function specFileFor(ctx: FlowContext, id: string | undefined): string[] {
  const root = ctx.place.specRoot;
  if (id) {
    const found = specFileIn(root, id);
    return found ? [found] : [];
  }
  return specCards(root)
    .filter((path) => {
      const lines = linesOf(readFileSync(path, 'utf8'));
      return lines.includes(`branch: ${ctx.place.branch}`) && !lines.includes('status: done');
    })
    .slice(0, 2);
}

export function specRelativePath(ctx: FlowContext, path: string): string {
  return path.startsWith(`${ctx.place.repo}/`) ? path.slice(ctx.place.repo.length + 1) : path;
}

export function specOf(ctx: FlowContext, path: string, text: string): Spec {
  const name = basename(path, '.md');
  const ticketFolder = `Tickets/${name}`;
  return {
    id: fieldOf(text, 'id'),
    title: fieldOf(text, 'title'),
    name,
    path,
    ticketFolder,
    index: `${ticketFolder}/_index.md`,
    mode: fieldOf(text, 'mode') || 'session',
    auto: frontmatterHas(linesOf(text), 'auto: true'),
    extra:
      filesIn(ctx.place.specRoot).find((candidate) => {
        const file = basename(candidate);
        return file.startsWith(`${name}.`) && file.endsWith('.md') && file !== `${name}.md`;
      }) ?? '',
  };
}

export async function resolveSpec(ctx: FlowContext, id?: string): Promise<Spec> {
  await specCheck(ctx);
  const found = specFileFor(ctx, id);
  const [path] = found;
  if (found.length !== 1 || path === undefined || !existsSync(path)) {
    throw new FlowFailure(`No one spec for '${id || ctx.place.branch}': ${found.join('\n')}`);
  }
  const text = readFileSync(path, 'utf8');
  const spec = specOf(ctx, path, text);
  if (!linesOf(text).some((line) => line.startsWith('vault: '))) {
    try {
      await ctx.vault.read(spec.index, INDEX_MARKER);
    } catch {
      await vaultOpen(ctx, spec);
    }
  }
  return spec;
}

export async function vaultOpen(ctx: FlowContext, spec: Spec): Promise<void> {
  const text = readFileSync(spec.path, 'utf8');
  const step = fieldOf(text, 'step');
  const status = fieldOf(text, 'status');
  const { branch, branchTag, repoName } = ctx.place;
  const relative = specRelativePath(ctx, spec.path);
  const folder = spec.ticketFolder;
  const now = ctx.clock.now();
  const today = ctx.clock.today();
  const links = ['summary', '01-analyst', '02-researcher', '03-architect', '04-developer', '05-qa', 'postmortem']
    .map((note) => `[[${folder}/${note}|${note}]]`)
    .join(' · ');
  const index = [
    '---',
    `id: ${spec.id}`,
    `title: ${spec.title}`,
    `step: ${step}`,
    `status: ${status}`,
    `mode: ${spec.mode}`,
    `branch: ${branch}`,
    `repo: ${repoName}`,
    `spec: ${relative}`,
    `created: ${today}`,
    `updated: ${today}`,
    `tags: [spec/${spec.id}, step/${step}, branch/${branchTag}, status/${status}]`,
    '---',
    SPEC_CARD,
    `\`#spec/${spec.id}\` · \`#step/${step}\` · \`#branch/${branchTag}\` · repo \`${repoName}\``,
    '',
    `# ${spec.id} — ${spec.title}`,
    '',
    `- ${links}`,
    `- spec: \`${relative}\``,
    '',
    '## Log',
    '',
    `- ${now} — ticket folder opened for the spec`,
  ].join('\n');
  const created = await ctx.vault.run('create', { path: spec.index, content: index });
  if (!/^Created: /m.test(created)) throw new FlowFailure(`could not create ${spec.index} in vault ${ctx.vaultName}`);
  const summaryPath = `${folder}/summary.md`;
  if (!/^# /m.test(await ctx.vault.run('read', { path: summaryPath }))) {
    await ctx.vault.run('create', {
      path: summaryPath,
      content:
        `# ${spec.id} — ${spec.title}\n\n## Where it stands\n\n${step} · ${status} — ticket folder opened (${now})\n\n` +
        '## Why\n\n## What\n\n## How\n\n## Decisions',
    });
  }
  const lines = readSpecLines(spec.path);
  if (!lines.some((line) => line.startsWith('vault: '))) {
    writeSpecLines(
      spec.path,
      mapFrontmatter(lines, (line) => (line.startsWith('repo: ') ? [line, `vault: ${folder}`] : [line])),
    );
  }
}
