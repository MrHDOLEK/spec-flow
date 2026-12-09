import { join } from 'node:path';
import { createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { decideCall } from '../../processes/spec-flow/rules/index.ts';
import { planOptions } from '../../adapters/coding-agent/index.ts';
import { policyPlace } from '../../adapters/call-target-facts/call-policy.fixture.ts';
import { browserProfilesRoot } from '../../adapters/agent-browser/index.ts';
import { agentProfile, loadConfiguration } from '../../adapters/settings-files/index.ts';
import { FLOW_SERVER_NAME } from '../../processes/spec-flow/values/index.ts';
import { launchPolicy, TOOL_REPOSITORY } from '../../adapters/coding-agent/launch-policy.fixture.ts';

describe('browser', () => {
  it('browser: the callback refuses an unlisted URL, and the launch serves the browser with its profile outside every write path', () => {
    const place = policyPlace();
    const { configuration } = loadConfiguration({ home: join(TOOL_REPOSITORY, 'no-home'), cwd: '/', env: {} });
    const qa = { ...agentProfile(configuration, 'qa'), browser: { hosts: ['localhost:5173'] } };
    const policy = launchPolicy(place, () => qa);
    const step = { specId: 'ZZ-1', owner: 'qa', noteActor: 'qa', role: 'actor' as const, cwd: place.worktree };
    const plan = policy.planner.plan(policy, step, { profile: policy.planner.profile(policy, step) });
    if ('refused' in plan) throw new Error(plan.refused);
    const options = planOptions(plan, createSdkMcpServer({ name: FLOW_SERVER_NAME, tools: [] }), policy.servers);
    expect(options.mcpServers?.browser).toMatchObject({ type: 'sdk', name: 'browser' });
    const goto = (url: string) => decideCall('mcp__browser__browser_goto', { url }, plan.callPolicy).kind;
    expect([goto('file:///etc/hosts'), goto('http://localhost:4111/'), goto('http://localhost:5173/')]).toEqual(['refuse', 'refuse', 'pass']);
    expect(decideCall('mcp__browser__browser_tabs', { action: 'new', url: 'https://example.org/' }, plan.callPolicy).kind).toBe('refuse');
    const folder = plan.browser?.profileFolder ?? '';
    expect(folder.startsWith(browserProfilesRoot(place.home))).toBe(true);
    expect((options.sandbox?.filesystem?.allowWrite ?? []).filter((path) => folder.startsWith(path))).toEqual([]);
  });
});
