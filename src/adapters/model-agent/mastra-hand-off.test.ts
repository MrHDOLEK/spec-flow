import type { ProcessInputStepArgs } from '@mastra/core/processors';
import { describe, expect, it } from 'vitest';
import { type MeterEvent, WRITE_HAND_OFF } from '../../core/process-engine/values/index.ts';
import { HAND_OFF_MESSAGE, HandOffGuard, type HandOffSettings } from '../../core/process-engine/operators/index.ts';
import { handOffApproval, handOffProcessor } from './mastra-hand-off.ts';

function reading(usedTokens: number, limitTokens = 160_000): MeterEvent {
  return { at: new Date(0), agentKey: 'analyst', stage: 'analyst', usedTokens, limitTokens, windowTokens: 200_000, atLimit: usedTokens >= limitTokens };
}

function guard(settings: Partial<HandOffSettings> = {}): HandOffGuard {
  return new HandOffGuard({ name: 'analyst', tools: new Set([WRITE_HAND_OFF]), graceCalls: 3, start: 'first', raiser: { raise: () => undefined }, ...settings });
}

describe('hand-off', () => {
  it('hand-off: mastra agent', async () => {
    const agent = guard();
    const processor = handOffProcessor(agent);
    const asked: string[] = [];
    const approve = handOffApproval(agent, async (toolName: string) => {
      asked.push(toolName);
      return { allowed: true } as const;
    });
    const step = { systemMessages: [{ role: 'system', content: 'brief' }] } as unknown as ProcessInputStepArgs;
    expect(await processor.processInputStep?.(step)).toBeUndefined();
    agent.metered(reading(160_000));
    expect(await processor.processInputStep?.(step)).toEqual({
      systemMessages: [
        { role: 'system', content: 'brief' },
        { role: 'system', content: HAND_OFF_MESSAGE },
      ],
    });
    expect(await processor.processInputStep?.(step)).toBeUndefined();
    const allowed = async (toolName: string) => (await approve(toolName, {})).allowed;
    for (const tool of ['mastra_workspace_execute_command', 'mastra_workspace_read_file', 'mastra_workspace_execute_command']) {
      expect(await allowed(tool)).toBe(true);
    }
    expect(await approve('mastra_workspace_execute_command', { command: 'ls' })).toEqual({ allowed: false, message: HAND_OFF_MESSAGE });
    expect(await allowed('write_hand_off')).toBe(true);
    expect(asked).toEqual(['mastra_workspace_execute_command', 'mastra_workspace_read_file', 'mastra_workspace_execute_command', 'write_hand_off']);
  });
});
