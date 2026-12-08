import { join } from 'node:path';
import { createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { decideCall } from '../actor-callbacks/call-decision.ts';
import { policyPlace } from '../actor-callbacks/callback-run.fixture.ts';
import { browserProfilesRoot } from '../adapters/agent-browser/index.ts';
import { actorProfile, loadConfiguration } from '../adapters/settings-files/index.ts';
import { FLOW_SERVER_NAME } from '../processes/spec-flow/values/index.ts';
import { launchPolicy, TOOL_REPOSITORY } from './launch-policy.fixture.ts';
import { launchPlan, stepProfile } from './launch-plan.ts';

describe('browser', () => {
  it('browser: the callback refuses an unlisted URL, and the launch serves the browser with its profile outside every write path', () => {
    const place = policyPlace();
    const { configuration } = loadConfiguration({ home: join(TOOL_REPOSITORY, 'no-home'), cwd: '/', env: {} });
    const qa = { ...actorProfile(configuration, 'qa'), browser: { hosts: ['localhost:5173'] } };
    const policy = launchPolicy(place, () => qa);
    const step = { specId: 'ZZ-1', owner: 'qa', noteActor: 'qa', role: 'actor' as const, cwd: place.worktree };
    const plan = launchPlan(policy, step, { profile: stepProfile(policy, step), flowServer: createSdkMcpServer({ name: FLOW_SERVER_NAME, tools: [] }) });
    if ('refused' in plan) throw new Error(plan.refused);
    expect(plan.options.mcpServers?.browser).toMatchObject({ type: 'sdk', name: 'browser' });
    const goto = (url: string) => decideCall('mcp__browser__browser_goto', { url }, plan.callPolicy).kind;
    expect([goto('file:///etc/hosts'), goto('http://localhost:4111/'), goto('http://localhost:5173/')]).toEqual(['refuse', 'refuse', 'pass']);
    expect(decideCall('mcp__browser__browser_tabs', { action: 'new', url: 'https://example.org/' }, plan.callPolicy).kind).toBe('refuse');
    const folder = plan.browser?.profileFolder ?? '';
    expect(folder.startsWith(browserProfilesRoot(place.home))).toBe(true);
    expect((plan.options.sandbox?.filesystem?.allowWrite ?? []).filter((path) => folder.startsWith(path))).toEqual([]);
  });
});
