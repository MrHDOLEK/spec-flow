import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { markdownTable } from '#lib/markdown-sections';
import { openNote } from '#processes/spec-flow/io';
import { type ScratchFlow, scratchFlow } from './scratch-flow.fixture.ts';
import { type ActorContext, actorContextFor, actorOperations, actorOperationsFor, actorTools, type SessionContext, sessionOperations } from '#processes/spec-flow/api';
import { ASK_REFUSALS } from '#processes/spec-flow/values';
import { BRIEFS_FOLDER, briefPath, namedTools } from '#adapters/prompt-files';
import { ACTOR_NAMES, notePath, type OwnerQuestion, type Spec } from '#processes/spec-flow/values';
import { SecretRedactor } from '#lib/secret-redaction';
import { writeHandOff } from '#engine/operators';
import { HAND_OFF_FORM } from '#processes/spec-flow/values';
import { INSTALL_ROOT } from '#lib/install-root';
import type { TurnRole } from '#engine/values';

const SPEC_TEXT =
  '---\nid: ZZ-1\ntitle: A test\nstep: analyst\nstatus: doing\nmode: run\nbranch: feature-x\nrepo: x\nupdated: 2000-01-01\ntags: []\n---\n<!-- spec-card -->\n\n## Log\n';

type Recorded = { lines: Array<{ actor: string; line: string }>; asked: OwnerQuestion[][]; stops: string[] };

async function operationsFlow(): Promise<{ flow: ScratchFlow; spec: Spec }> {
  const flow = scratchFlow();
  writeFileSync(join(flow.specRoot, 'ZZ-1-a-test.md'), SPEC_TEXT);
  writeFileSync(join(flow.specRoot, 'README.md'), '# Specs\n\n## Project hook\n\n- **ID prefix:** ZZ\n');
  flow.ports.place.branch = 'feature-x';
  const spec = await flow.ports.specFiles.resolve(flow.ports, 'ZZ-1');
  for (const [actor, critic] of [
    ['analyst', 'hard'],
    ['researcher', 'hard'],
    ['qa', 'none'],
  ] as const) {
    await openNote(flow.ports, spec, actor, critic, actor);
  }
  return { flow, spec };
}

function actorContext(flow: ScratchFlow, spec: Spec, actor: string, recorded: Recorded): ActorContext {
  return {
    flow: flow.ports,
    spec,
    actor,
    step: 'work',
    reviewsAtEnd: false,
    redactor: new SecretRedactor(),
    writing: (_actor, write) => write(async () => {}),
    wrote: (actor, line) => recorded.lines.push({ actor, line }),
    askOwner: async (questions) => {
      recorded.asked.push(questions);
      return JSON.stringify(questions.map((question) => ({ id: question.id, key: question.recommended, words: 'as recommended' })));
    },
    stop: async (name, line) => {
      recorded.stops.push(`${name}: ${line}`);
      return `stopped: ${name}`;
    },
  };
}

async function call(context: ActorContext, name: string, args: Record<string, unknown> = {}): Promise<string> {
  const operation = actorOperationsFor(context).find((candidate) => candidate.name === name);
  if (!operation) return `not served: ${name}`;
  const parsed = z.object(operation.inputSchema).parse(args);
  return operation.run(context, parsed);
}

async function sessionCall(context: SessionContext, name: string, args: Record<string, unknown> = {}): Promise<string> {
  const operation = sessionOperations.find((candidate) => candidate.name === name);
  if (!operation) return `not served: ${name}`;
  return operation.run(context, z.object(operation.inputSchema).parse(args));
}

describe('operations', () => {
  let flow: ScratchFlow;
  let spec: Spec;
  let recorded: Recorded;
  const note = (actor: string): string => readFileSync(join(flow.vaultFolder, notePath(spec.ticketFolder, actor)), 'utf8');
  const summary = (): string => readFileSync(join(flow.vaultFolder, spec.ticketFolder, 'summary.md'), 'utf8');

  beforeEach(async () => {
    ({ flow, spec } = await operationsFlow());
    recorded = { lines: [], asked: [], stops: [] };
  });

  it('operations: the actor scope and the session scope list each operation with a zod schema', () => {
    expect(actorOperations.map((operation) => operation.name)).toEqual([
      'spec_context',
      'note_read',
      'set_section',
      'section_line',
      'note_log',
      'summary_section',
      'ask_owner',
      'stop',
      'knowledge',
      'knowledge_topics',
      'knowledge_write',
      'final_review',
      'write_hand_off',
      'vault_page_read',
      'spec_align',
    ]);
    expect(sessionOperations.map((operation) => operation.name)).toEqual([
      'spec_new',
      'board_init',
      'board_sync',
      'board_show',
      'spec_status',
      'spec_context',
      'note_read',
      'set_section',
      'section_line',
      'note_log',
      'summary_section',
    ]);
    for (const operation of [...actorOperations, ...sessionOperations]) {
      expect(z.object(operation.inputSchema).safeParse({}).success || Object.keys(operation.inputSchema).length > 0).toBe(true);
    }
    expect(z.object(sessionOperations[0]?.inputSchema ?? {}).safeParse({ title: 3 }).success).toBe(false);
  });

  it('ask_owner: a question keeps its decision kind, so auto can pass a kind the owner does not wait for', () => {
    const askOwner = actorOperations.find((operation) => operation.name === 'ask_owner');
    const question = { id: 'Q1', options: [{ key: 'A', label: 'short name' }], recommended: 'A', kind: 'naming' };
    const parsed = z.object(askOwner?.inputSchema ?? {}).parse({ questions: [question] }) as { questions: { kind?: string }[] };
    expect(parsed.questions[0]?.kind).toBe('naming');
  });

  it('operations: the critic gets the read operations only, and a slice agent also its hand-off', () => {
    const reads = ['spec_context', 'note_read', 'knowledge', 'knowledge_topics', 'vault_page_read'];
    for (const role of ['critic', 'slice'] as const) {
      const context = actorContextFor(
        {
          subject: 'ZZ-1',
          stage: 'developer',
          role,
          step: 'critique',
          traits: { reviewsAtEnd: false, opensPullRequest: false },
          redactor: new SecretRedactor(),
          askHuman: async () => ({ kind: 'refused', reply: 'no' }),
          stop: async () => 'stopped',
          writing: (_actor, write) => write(async () => {}),
          wrote: () => {},
        },
        flow.ports,
        spec,
      );
      expect(actorOperationsFor(context).map((operation) => operation.name)).toEqual(role === 'slice' ? [...reads.slice(0, 4), 'write_hand_off', 'vault_page_read'] : reads);
    }
    const developer = { ...actorContext(flow, spec, 'developer', recorded), role: 'actor' as const };
    expect(actorOperationsFor(developer).map((operation) => operation.name)).toContain('set_section');
  });

  it('operations: an AskUserQuestion refusal names ask_owner only to a role that is served ask_owner', () => {
    const roles: TurnRole[] = ['actor', 'critic', 'slice', 'close', 'postmortem'];
    const told = roles.map((role) => {
      const context = actorContextFor(
        {
          subject: 'ZZ-1',
          stage: 'analyst',
          role,
          step: 'work',
          traits: { reviewsAtEnd: false, opensPullRequest: false },
          redactor: new SecretRedactor(),
          askHuman: async () => ({ kind: 'refused', reply: 'no' }),
          stop: async () => 'stopped',
          writing: (_actor, write) => write(async () => {}),
          wrote: () => {},
        },
        flow.ports,
        spec,
      );
      const served = actorOperationsFor(context).some((operation) => operation.name === 'ask_owner');
      return `${role}: served ${served}, named ${ASK_REFUSALS[role].includes('ask_owner')}`;
    });
    expect(told).toEqual(roles.map((role) => `${role}: served ${role === 'actor'}, named ${role === 'actor'}`));
  });

  it('operations: spec_new refuses a work or a brief with a line that is exactly ## <name>', async () => {
    const specNew = sessionOperations.find((operation) => operation.name === 'spec_new');
    for (const field of ['work', 'brief']) {
      expect(await specNew?.run({} as SessionContext, { title: 'Print the date', [field]: 'The design.\n## Approach\nbuild it' })).toBe(
        'refused: a line that is exactly ## <name> inside a body, because it ends the section',
      );
    }
  });

  it('operations: spec_new refuses a hook that asks the owner in one line', async () => {
    const hook = join(flow.specRoot, 'README.md');
    writeFileSync(hook, `${readFileSync(hook, 'utf8')}- **Verification:** <ask the owner: the command that says a change is good>\n`);
    const specNew = sessionOperations.find((operation) => operation.name === 'spec_new');

    const answer = await specNew?.run({ flow: flow.ports } as SessionContext, { title: 'Print the date' });

    expect({ answer, specs: flow.ports.specFiles.fileNames(flow.specRoot) }).toEqual({
      answer: `refused: no spec opened: the project hook ${hook} still asks the owner in 1 lines. Run spec-run board init on a terminal to fill them`,
      specs: ['README.md', 'ZZ-1-a-test.md'],
    });
  });

  it('operations: spec_new takes an issue number that is a positive integer', () => {
    const specNewSchema = z.object(sessionOperations.find((operation) => operation.name === 'spec_new')?.inputSchema ?? {});
    expect(specNewSchema.safeParse({ title: 'From an issue', issue: 42 }).success).toBe(true);
    for (const issue of [0, -3, 1.5, '42']) {
      expect(specNewSchema.safeParse({ title: 'From an issue', issue }).success).toBe(false);
    }
  });

  it('operations: an actor writes its own note, and its log lines are the run\'s own', async () => {
    const analyst = actorContext(flow, spec, 'analyst', recorded);
    expect(await call(analyst, 'set_section', { section: 'Work', body: 'The problem.\n' })).toBe('ok');
    expect(await call(analyst, 'note_log', { line: 'work written' })).toBe('ok');
    expect(await call(analyst, 'section_line', { section: 'Critique', text: 'round 1: green' })).toBe('ok');
    expect(note('analyst')).toContain('## Work\n\nThe problem.\n\n## Clarify');
    expect(note('researcher')).not.toContain('The problem.');
    expect(recorded.lines).toEqual([{ actor: 'analyst', line: 'work written' }]);
    expect(note('analyst')).toMatch(/\n- [0-9-]+ [0-9:]+ — work written\n/);
    expect(await call(analyst, 'note_read', { actor: 'qa' })).toContain('# qa');
  });

  it('hand-off: two slices that write their hand-offs into one note at once both keep their block', async () => {
    const slice = (name: string): ActorContext => ({
      ...actorContext(flow, spec, 'analyst', recorded),
      role: 'slice',
      writeHandOff: (text, notes) => writeHandOff(notes, new SecretRedactor(), HAND_OFF_FORM, { document: 'analyst', name, text }),
    });
    const written = await Promise.all(['S1', 'S2', 'S3'].map((name) => call(slice(name), 'write_hand_off', { text: `The hand-off of ${name}.` })));
    expect(written).toEqual(['ok', 'ok', 'ok']);
    for (const name of ['S1', 'S2', 'S3']) expect(note('analyst')).toContain(`### Hand-off: ${name}\n\nThe hand-off of ${name}.`);
  });

  it('note lint: section_line and note_log refuse a line that breaks the notes rules, and write nothing', async () => {
    const analyst = actorContext(flow, spec, 'analyst', recorded);
    const before = note('analyst');
    expect(await call(analyst, 'section_line', { section: 'Critique', text: 'round 1: <b>green</b>' })).toMatch(/^refused: lint: .*MD033/);
    expect(await call(analyst, 'note_log', { line: 'see https://example.com/x' })).toMatch(/^refused: lint: .*MD034/);
    expect(note('analyst')).toBe(before);
    expect(recorded.lines).toEqual([]);
    expect(await call(analyst, 'section_line', { section: 'Critique', text: 'round 1: `<b>` is green' })).toBe('ok');
  });

  it('operations: set_section refuses a section outside the four and Critique in the qa note', async () => {
    const before = note('qa');
    expect(await call(actorContext(flow, spec, 'qa', recorded), 'set_section', { section: 'Critique', body: 'x' })).toBe(
      "refused: qa's note has no Critique",
    );
    expect(await call(actorContext(flow, spec, 'qa', recorded), 'set_section', { section: 'Log', body: 'x' })).toMatch(
      /^refused: the section Log is not one of/,
    );
    expect(await call(actorContext(flow, spec, 'close', recorded), 'note_log', { line: 'x' })).toBe('refused: close has no note');
    expect(note('qa')).toBe(before);
  });

  it('operations: a literal backslash before n or t, a heading line and a broken line are refused', async () => {
    const analyst = actorContext(flow, spec, 'analyst', recorded);
    const before = note('analyst');
    expect(await call(analyst, 'set_section', { section: 'Work', body: 'one\\ntwo' })).toMatch(/^refused: a literal backslash/);
    expect(await call(analyst, 'set_section', { section: 'Work', body: 'a\n## Feedback\nb' })).toMatch(/^refused: a line that is exactly ##/);
    expect(await call(analyst, 'note_log', { line: 'one\ntwo' })).toBe('refused: a line is one line, with no line break');
    expect(note('analyst')).toBe(before);
    expect(recorded.lines).toHaveLength(0);
  });

  it('operations: summary_section writes only the sections the actor owns, and the researcher writes the Constraints part', async () => {
    expect(await call(actorContext(flow, spec, 'analyst', recorded), 'summary_section', { section: 'What', body: 'The thing.' })).toBe('ok');
    expect(await call(actorContext(flow, spec, 'analyst', recorded), 'summary_section', { section: 'How', body: 'x' })).toBe(
      'refused: analyst does not own the summary section How; it owns Why, What',
    );
    expect(await call(actorContext(flow, spec, 'developer', recorded), 'summary_section', { section: 'Why', body: 'x' })).toBe(
      'refused: developer does not own the summary section Why',
    );
    const researcher = actorContext(flow, spec, 'researcher', recorded);
    expect(await call(researcher, 'summary_section', { section: 'What', body: '- binds: one' })).toBe('ok');
    expect(await call(researcher, 'summary_section', { section: 'What', body: '- binds: two' })).toBe('ok');
    expect(summary()).toContain('## What\n\nThe thing.\n\n*Constraints*\n\n- binds: two\n\n## How');
  });

  it('operations: ask_owner refuses an ID whose open answer is not in Clarify, and asks the others', async () => {
    const analyst = actorContext(flow, spec, 'analyst', recorded);
    await call(analyst, 'set_section', { section: 'Clarify', body: '### Q1 — Which format?\n\n**Answer:** —\n\n### Q2 — Done?\n\n**Answer:** A. "yes" (owner, 2026-12-03)\n' });
    const question = (id: string): OwnerQuestion => ({ id, options: [{ key: 'A', label: 'ISO' }, { key: 'B', label: 'local' }], recommended: 'A' });
    expect(await call(analyst, 'ask_owner', { questions: [question('Q1'), question('Q2')] })).toBe(
      'refused: no **Answer:** — under Q2 in your ## Clarify. Write each question there first',
    );
    expect(await call(analyst, 'ask_owner', { questions: [question('Q3')] })).toMatch(/^refused: no \*\*Answer:\*\* — under Q3/);
    expect(await call(analyst, 'ask_owner', { questions: [{ ...question('Q1'), recommended: 'C' }] })).toMatch(/^refused: Q1 recommends C/);
    expect(recorded.asked).toHaveLength(0);
    expect(JSON.parse(await call(analyst, 'ask_owner', { questions: [question('Q1')] }))).toEqual([
      { id: 'Q1', key: 'A', words: 'as recommended' },
    ]);
    expect(recorded.asked).toHaveLength(1);
  });

  it('operations: the post-mortem gets no ask_owner, and its postmortem-actions stop carries the entry', async () => {
    const postmortem = actorContext(flow, spec, 'postmortem', recorded);
    const ask = { questions: [{ id: 'A1', options: [{ key: 'yes', label: 'yes' }, { key: 'no', label: 'no' }], recommended: 'yes' }] };
    expect(await call(postmortem, 'ask_owner', ask)).toBe('not served: ask_owner');
    const line = '1 actions proposed: Tickets/ZZ-1/postmortem.md';
    expect(await call(postmortem, 'stop', { name: 'postmortem-actions', line })).toMatch(/^refused: postmortem-actions carries the whole entry/);
    expect(await call(postmortem, 'stop', { name: 'postmortem-actions', line, entry: '### Proposed actions\n- [ ] A1 — a\\nb' })).toMatch(/^refused: a literal backslash/);
    expect(await call(postmortem, 'stop', { name: 'postmortem-actions', line, entry: '### Proposed actions\n- [ ] A1 — `AGENT.md`: "a line"' })).toMatch(
      /^refused: postmortem-actions carries the whole entry, headed ## <date> — /,
    );
    expect(recorded.stops).toEqual([]);
    const entry = '## 2026-12-04 — ZZ-1, analyst → qa\n\n### Proposed actions\n- [ ] A1 — `AGENT.md`: "a line"';
    expect(await call(postmortem, 'stop', { name: 'postmortem-actions', line, entry })).toBe('stopped: postmortem-actions');
    expect(recorded.stops).toEqual([`postmortem-actions: ${line}`]);
    expect(recorded.asked).toEqual([]);
  });

  it('operations: stop hands the named stop to the run', async () => {
    const developer = actorContext(flow, spec, 'developer', recorded);
    expect(await call(developer, 'stop', { name: 'blocks', line: 'stand-in' })).toBe('stopped: blocks');
    expect(() => z.object(actorOperations.find((operation) => operation.name === 'stop')?.inputSchema ?? {}).parse({ name: 'nap', line: 'x' })).toThrow();
    expect(recorded.stops).toEqual(['blocks: stand-in']);
  });

  it("operations: knowledge_write is served only to close and final_review only to qa, which a policy with no final review refuses even with auto on", async () => {
    const names = (actor: string) => actorOperationsFor(actorContext(flow, spec, actor, recorded)).map((operation) => operation.name);
    expect(names('analyst')).not.toContain('knowledge_write');
    expect(names('analyst')).not.toContain('final_review');
    expect(names('close')).toContain('knowledge_write');
    expect(names('qa')).toContain('final_review');
    expect(await call(actorContext(flow, { ...spec, auto: true }, 'qa', recorded), 'final_review', { body: '- D1' })).toBe(
      "refused: the run's answer policy has no final review",
    );
  });

  it("operations: final_review is served to the analyst only at the run's final-review step of a question spec", async () => {
    const names = (context: ActorContext) => actorOperationsFor(context).map((operation) => operation.name);
    const reviewing = { ...actorContext(flow, spec, 'analyst', recorded), step: 'final-review' };
    expect(names(actorContext(flow, spec, 'analyst', recorded))).not.toContain('final_review');
    expect(names(reviewing)).toContain('final_review');
    expect(await call(reviewing, 'final_review', { body: '- D1' })).toBe("refused: the run's answer policy has no final review");
  });

  it("operations: spec_align pads the spec's tables and leaves the rest of the file", async () => {
    const qa = actorContext(flow, spec, 'qa', recorded);
    writeFileSync(spec.path, `${SPEC_TEXT}\n| # | Result |\n|---|---|\n| G1 | ✅ ran on the cluster |\n`);
    expect(await call(qa, 'spec_align')).toBe('aligned: 1 table');
    expect(readFileSync(spec.path, 'utf8')).toBe(`${SPEC_TEXT}\n${markdownTable(['#', 'Result'], [['G1', '✅ ran on the cluster']])}\n`);
    expect(await call(qa, 'spec_align')).toBe('aligned: 0 tables');
    expect(await call({ ...qa, role: 'critic' }, 'spec_align')).toBe('not served: spec_align');
  });

  it('operations: vault_page_read reads Tickets/ and Knowledge/ only', async () => {
    const researcher = actorContext(flow, spec, 'researcher', recorded);
    expect(await call(researcher, 'vault_page_read', { path: notePath(spec.ticketFolder, 'qa') })).toContain('# qa');
    expect(await call(researcher, 'vault_page_read', { path: 'Boards/Pipeline.md' })).toBe(
      'refused: a page read reaches only Tickets/ and Knowledge/',
    );
    expect(await call(researcher, 'vault_page_read', { path: 'Tickets/../Boards/Pipeline.md' })).toMatch(/^refused: a page path/);
  });

  it('operations: the actor tools list the allowed operations and answer a call', async () => {
    const tools = actorTools(actorContext(flow, spec, 'analyst', recorded));

    const answer = await tools.find((tool) => tool.name === 'note_log')?.call({ line: 'work written' });

    expect(tools.map((tool) => tool.name)).not.toContain('knowledge_write');
    expect(answer).toBe('ok');
    expect(recorded.lines).toHaveLength(1);
  });

  it('operations: the actor tools write a remembered secret of a note_log line redacted', async () => {
    const redactor = new SecretRedactor();
    redactor.remember('TOKEN', 'dummy-token-7c41e2');
    const tools = actorTools({ ...actorContext(flow, spec, 'analyst', recorded), redactor });

    await tools.find((tool) => tool.name === 'note_log')?.call({ line: 'used dummy-token-7c41e2 once' });

    expect(note('analyst')).toContain('used [secret: TOKEN] once');
  });

  describe('the session scope', () => {
    let held: boolean;
    let session: SessionContext;

    beforeEach(() => {
      held = true;
      session = { flow: flow.ports, runHolds: async () => held, runStatus: async () => 'suspended: clarify' };
    });

    it('operations: a session write to a spec a run holds lands and adds a session line', async () => {
      expect(await sessionCall(session, 'set_section', { spec: 'ZZ-1', actor: 'analyst', section: 'Work', body: 'From a session.' })).toBe('ok');
      expect(await sessionCall(session, 'summary_section', { spec: 'ZZ-1', section: 'How', body: 'One paragraph.' })).toBe('ok');
      expect(await sessionCall(session, 'note_log', { spec: 'ZZ-1', actor: 'analyst', line: 'session line' })).toBe('ok');
      expect(note('analyst')).toContain('From a session.');
      expect(note('analyst')).toMatch(/— session wrote: set_section Work\n/);
      expect(note('analyst')).toMatch(/— session wrote: summary_section How\n/);
      expect(note('analyst')).toMatch(/— session line\n$/);
      expect(summary()).toContain('## How\n\nOne paragraph.\n');
    });

    it('operations: a session write to a spec no run holds adds no session line', async () => {
      held = false;
      expect(await sessionCall(session, 'section_line', { spec: 'ZZ-1', actor: 'qa', section: 'Work', text: 'a line' })).toBe('ok');
      expect(note('qa')).not.toContain('session wrote');
      expect(await sessionCall(session, 'summary_section', { spec: 'ZZ-1', section: 'Where it stands', body: 'x' })).toMatch(
        /^refused: the summary section Where it stands/,
      );
    });

    it('operations: the session reads the status, the history and the context of a spec', async () => {
      expect(await sessionCall(session, 'spec_status', { spec: 'ZZ-1' })).toBe('ZZ-1: analyst/doing\nsuspended: clarify');
      expect(await sessionCall(session, 'spec_status', { spec: 'ZZ-1', history: true })).toMatch(/^analyst: - [0-9-]+ [0-9:]+ — opened$/m);
      expect(await sessionCall(session, 'spec_context', { spec: 'ZZ-1' })).toContain('ticket folder: Tickets/ZZ-1-a-test');
      expect(await sessionCall(session, 'spec_context', { spec: 'ZZ-9' })).toMatch(/^refused: No one spec for 'ZZ-9'/);
    });
  });
});

const BRIEFS_REPO = process.env.SPEC_RUN_BRIEFS_REPO ?? INSTALL_ROOT;

describe('operations: briefs', () => {
  const runSteps = ['work', 'critique', 'settle', 'clarify', 'feedback', 'final-review'];
  const served = (actor: string): string[] =>
    actorOperations
      .filter((operation) => runSteps.some((step) => operation.allowed({ actor, step } as ActorContext)))
      .map((operation) => operation.name);

  it.each(ACTOR_NAMES)(`operations: briefs: every tool the ${BRIEFS_FOLDER}/%s.md brief names exists for it`, (name) => {
    const path = briefPath(BRIEFS_REPO, name);
    expect(existsSync(path), `${path} is missing`).toBe(true);
    const actor = name === 'critic' ? 'analyst' : name;
    const unknown = namedTools(readFileSync(path, 'utf8')).filter((tool) => !served(actor).includes(tool as never));
    expect(unknown, `${name}.md names tools the actor scope does not serve it`).toEqual([]);
  });
});
