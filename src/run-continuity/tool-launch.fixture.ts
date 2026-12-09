import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { TurnHost } from '../core/process-engine/io/index.ts';
import { type ActorOutcome, isSpecTraits } from '../processes/spec-flow/values/index.ts';
import type { LaunchRun, LaunchStep } from '../command-line/start-up/index.ts';
import { actorServerContext } from '../adapters/coding-agent/index.ts';

export type ToolAct = {
  step: LaunchStep;
  run: LaunchRun;
  call(name: string, args?: Record<string, unknown>): Promise<string>;
};

export type ToolScript = (act: ToolAct) => Promise<ActorOutcome | undefined>;

let sessions = 0;

function reviewsAtEnd(run: LaunchRun): boolean {
  const { traits } = run.answerPolicy;
  return isSpecTraits(traits) && traits.reviewsAtEnd;
}

function ended(text = ''): ActorOutcome {
  return { kind: 'ended', sessionId: '', text };
}

export async function writeFeedback(act: ToolAct): Promise<void> {
  await act.call('set_section', { section: 'Feedback', body: `${act.step.noteActor} feedback` });
  await act.call('note_log', { line: 'feedback written' });
}

export async function wellBehaved(act: ToolAct): Promise<ActorOutcome> {
  const { step } = act;
  if (step.role === 'critic') return ended('finding: none');
  if (step.role === 'close') return ended('closed');
  if (step.role === 'postmortem') return ended('### Entry\n\nThe run went through.');
  if (step.role === 'slice') return ended('slice built');
  if (step.step === 'control') return ended('');
  if (step.step === 'work') {
    await act.call('set_section', { section: 'Work', body: `${step.noteActor} work` });
    await act.call('note_log', { line: 'work written' });
    return ended();
  }
  if (step.step === 'settle') await act.call('note_log', { line: 'critique settled' });
  await writeFeedback(act);
  if (step.noteActor === 'qa' && reviewsAtEnd(act.run)) await act.call('final_review', { body: '- qa green, nothing assumed' });
  return ended();
}

function replyText(result: Awaited<ReturnType<Client['callTool']>>): string {
  const content = (result.content ?? []) as Array<{ type: string; text?: string }>;
  return content.map((item) => item.text ?? '').join('\n');
}

export function toolLaunch(launches: LaunchStep[], calls: string[], script?: ToolScript) {
  return async (run: LaunchRun, step: LaunchStep, host: TurnHost): Promise<ActorOutcome> => {
    launches.push(step);
    sessions += 1;
    const sessionId = step.resumeSession ?? `session-${step.owner}-${sessions}`;
    host.sessionStarted(sessionId);
    let cut = false;
    const server = run.actorServer(
      actorServerContext(run, host, step, () => {
        cut = true;
      }),
    ) as McpSdkServerConfigWithInstance;
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.instance.connect(serverSide);
    const client = new Client({ name: 'tool-launch', version: '0.1.0' });
    await client.connect(clientSide);
    const act: ToolAct = {
      step,
      run,
      call: async (name, args = {}) => {
        const reply = replyText(await client.callTool({ name, arguments: args }));
        calls.push(`${step.owner}: ${name} → ${reply.split('\n')[0] ?? ''}`);
        return reply;
      },
    };
    try {
      const outcome = (await script?.(act)) ?? (await wellBehaved(act));
      const suspension = run.suspended();
      if (suspension && cut && outcome.kind !== 'failed') return { kind: 'suspended', sessionId, suspension, text: outcome.text };
      return { ...outcome, sessionId };
    } finally {
      await client.close();
    }
  };
}
