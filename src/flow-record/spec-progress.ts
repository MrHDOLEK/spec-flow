import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ActionOutcome } from '../processes/spec-flow/values/index.ts';
import type { LineRecorder } from '../core/process-engine/storage/index.ts';
import { notFound } from '../vault-client/guarded-vault.ts';
import type { FlowContext } from './flow-context.ts';
import { FlowFailure } from './flow-failure.ts';
import { checkedSection } from './note-lint.ts';
import { setSection } from './notes.ts';
import { gitCommonDir, git, onDefaultBranch, type RepoPlace } from './repo-place.ts';
import { INDEX_MARKER, type Spec } from './spec-resolution.ts';
import { mapFrontmatter, readSpecLines, withFlags, writeSpecLines } from './spec-file.ts';
import { escapeRegex } from '../lib/regex-literal/index.ts';

export const SUMMARY_MARKER = /^## Where it stands$/m;
export const FINAL_REVIEW_MARKER = /^## Final review$/m;

export function summaryPath(spec: { ticketFolder: string }): string {
  return `${spec.ticketFolder}/summary.md`;
}

export async function bump(
  ctx: FlowContext,
  spec: Spec,
  step: string,
  status: string,
  line: string,
  recorder: LineRecorder = async () => {},
): Promise<void> {
  const index = await ctx.vault.read(spec.index, INDEX_MARKER);
  const summary = summaryPath(spec);
  const summaryText = notFound(await ctx.vault.run('read', { path: summary }))
    ? ''
    : await ctx.vault.read(summary, SUMMARY_MARKER);
  const { id } = spec;
  const today = ctx.clock.today();
  const now = ctx.clock.now();
  const tags = `[spec/${id}, step/${step}, branch/${ctx.place.branchTag}, status/${status}]`;
  const logLine = `- ${now} — ${line}`;
  await recorder(logLine);
  writeSpecLines(spec.path, [
    ...mapFrontmatter(readSpecLines(spec.path), (existing) => {
      if (existing.startsWith('step: ')) return [`step: ${step}`];
      if (existing.startsWith('status: ')) return [`status: ${status}`];
      if (existing.startsWith('updated: ')) return [`updated: ${today}`];
      if (existing.startsWith('tags: ')) return [`tags: ${tags}`];
      return [existing];
    }),
    logLine,
  ]);
  const cardPrefix = new RegExp(`^\`#spec/${escapeRegex(id)}\` · \`#step/[a-z]*\``);
  const newIndex = [
    ...index.split('\n').map((existing) => {
      if (existing.startsWith('step: ')) return `step: ${step}`;
      if (existing.startsWith('status: ')) return `status: ${status}`;
      if (existing.startsWith('updated: ')) return `updated: ${today}`;
      if (existing.startsWith('tags: ')) return `tags: ${tags}`;
      return existing.replace(cardPrefix, `\`#spec/${id}\` · \`#step/${step}\``);
    }),
    logLine,
  ].join('\n');
  await ctx.vault.write(spec.index, newIndex, INDEX_MARKER);
  if (summaryText) {
    const out: string[] = [];
    let skip = false;
    for (const existing of summaryText.split('\n')) {
      if (existing === '## Where it stands') {
        out.push(existing, '', `${step} · ${status} — ${line} (${now})`, '');
        skip = true;
        continue;
      }
      if (existing.startsWith('## ')) skip = false;
      if (!skip) out.push(existing);
    }
    await ctx.vault.write(summary, out.join('\n'), SUMMARY_MARKER);
  }
}

async function writeFlags(ctx: FlowContext, spec: Spec, mode: string, auto: boolean, autonomy: string): Promise<void> {
  const index = await ctx.vault.read(spec.index, INDEX_MARKER);
  await ctx.vault.write(spec.index, withFlags(index.split('\n'), mode, auto, autonomy).join('\n'), INDEX_MARKER);
  writeSpecLines(spec.path, withFlags(readSpecLines(spec.path), mode, auto, autonomy));
  spec.mode = mode;
  spec.auto = auto;
}

export const RUN_MODE = 'run';

export async function setAuto(ctx: FlowContext, spec: Spec, on: boolean, autonomy = ''): Promise<void> {
  if (!on) {
    await writeFlags(ctx, spec, spec.mode || 'session', false, autonomy);
    return;
  }
  if (onDefaultBranch(ctx.place)) throw new FlowFailure(`auto refused: ${ctx.place.branch} is the default branch`);
  await writeFlags(ctx, spec, RUN_MODE, true, autonomy);
}

export const FINAL_REVIEW_WAITS = 'final review: waiting on the owner';

export async function writeFinalReview(ctx: FlowContext, spec: Spec, body: string): Promise<void> {
  const path = summaryPath(spec);
  const summary = await ctx.vault.read(path, SUMMARY_MARKER);
  if (!summary.split('\n').includes('## Final review')) {
    checkedSection('Final review', body);
    await ctx.vault.write(path, `${summary}\n\n## Final review`, FINAL_REVIEW_MARKER);
  }
  await setSection(ctx, path, 'Final review', body);
}

export async function finalReview(ctx: FlowContext, spec: Spec, body: string): Promise<void> {
  await writeFinalReview(ctx, spec, body);
  await bump(ctx, spec, 'qa', 'blocked', FINAL_REVIEW_WAITS);
}

export type PullRequestVerdict = { ok: boolean; message: string };

export function autoPrCheck(place: RepoPlace): PullRequestVerdict {
  const readme = join(place.specRoot, 'README.md');
  const hookSaysYes =
    existsSync(readme) && readFileSync(readme, 'utf8').split('\n').some((line) => /^- \*\*Auto PR:\*\* *yes$/.test(line));
  if (!hookSaysYes) return { ok: false, message: "no pull request: the project hook has no '- **Auto PR:** yes'" };
  if (git(place.repo, ['remote', 'get-url', 'origin']).code !== 0) {
    return { ok: false, message: `no pull request: ${place.repoName} has no origin` };
  }
  const common = gitCommonDir(place.repo);
  if (common && existsSync(join(common, 'local-only', 'pre-push'))) {
    return { ok: false, message: `no pull request: ${place.repoName} runs in local-only mode` };
  }
  if (onDefaultBranch(place)) return { ok: false, message: `no pull request: ${place.branch} is the default branch` };
  return { ok: true, message: '' };
}

export async function deleteSummary(ctx: FlowContext, spec: Spec): Promise<string> {
  return ctx.vault.run('delete', { path: summaryPath(spec) });
}

export function postmortemPath(spec: { ticketFolder: string }): string {
  return `${spec.ticketFolder}/postmortem.md`;
}

const POSTMORTEM_MARKER = /^# /m;

export async function appendPostmortem(ctx: FlowContext, spec: Spec, entry: string): Promise<void> {
  const path = postmortemPath(spec);
  if (notFound(await ctx.vault.run('read', { path }))) {
    await ctx.vault.run('create', { path, content: `# ${spec.id} — post-mortems` });
  }
  await ctx.vault.read(path, POSTMORTEM_MARKER);
  await ctx.vault.run('append', { path, content: `\n${entry.replace(/\n+$/, '')}` });
}

export const POSTMORTEM_ENTRY_HEADING = /^## \d{4}-\d{2}-\d{2} — /;
const REFUSED_MARK = ' — refused by the owner: ';
const LEFT_MARK = ' — left proposed: ';
const SETTLED_MARKS = [REFUSED_MARK, LEFT_MARK];
export type { ActionOutcome } from '../processes/spec-flow/values/index.ts';

export async function tickPostmortemAction(
  ctx: FlowContext,
  spec: Spec,
  action: string,
  outcome: ActionOutcome,
): Promise<void> {
  const path = postmortemPath(spec);
  const lines = (await ctx.vault.read(path, POSTMORTEM_MARKER)).split('\n');
  const open = `- [ ] ${action} — `;
  const entryStart = lines.findLastIndex((line) => POSTMORTEM_ENTRY_HEADING.test(line));
  if (entryStart < 0) throw new FlowFailure(`no post-mortem entry headed ## <date> — in ${path}`);
  const at = lines.findIndex(
    (line, index) => index > entryStart && line.startsWith(open) && !SETTLED_MARKS.some((mark) => line.includes(mark)),
  );
  if (at < 0) throw new FlowFailure(`no open action ${action} in the last entry of ${path}`);
  const line = lines[at] ?? '';
  if ('written' in outcome) lines[at] = `- [x] ${line.slice(6)} — written: ${outcome.written}`;
  else if ('refused' in outcome) lines[at] = `${line}${REFUSED_MARK}"${outcome.refused}"`;
  else lines[at] = `${line}${LEFT_MARK}${outcome.left}`;
  await ctx.vault.write(path, lines.join('\n'), POSTMORTEM_MARKER);
}
