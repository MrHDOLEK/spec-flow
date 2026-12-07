import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ActorProfile } from '../core/process-engine/values/index.ts';
import { claudeHome } from './claude-home.fixture.ts';
import { fileSourceRefusal, repositorySettingsRefusal } from './repository-settings.ts';

const PROFILE: ActorProfile = {
  actor: 'developer',
  runner: 'claude-code',
  account: 'default',
  prompt: { brief: 'developer', references: [] },
  tools: ['Bash'],
  allow: [],
  deny: [],
  ask: [],
  sandbox: { kind: 'local', write: [], read: [], denyRead: [], denyWrite: [], domains: [] },
  browser: { hosts: [] },
  mcpServers: ['spec-run'],
  plugins: ['context7@claude-plugins-official'],
  skills: [],
  environment: [],
  credentials: {},
};

function repository(files: Record<string, unknown>): string {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-repo-settings-'));
  mkdirSync(join(folder, '.claude'));
  for (const [name, value] of Object.entries(files)) writeFileSync(join(folder, '.claude', name), JSON.stringify(value));
  return folder;
}

function check(folder: string) {
  return repositorySettingsRefusal({ folders: [folder], profile: PROFILE });
}

describe('repository settings', () => {
  it('repository settings: env, apiKeyHelper, additionalDirectories and a plugin turned on are refused, in settings.json and settings.local.json', () => {
    const cases: [string, Record<string, unknown>, string][] = [
      ['settings.json', { env: { TOKEN: 'x' } }, 'env'],
      ['settings.local.json', { apiKeyHelper: '/bin/echo key' }, 'apiKeyHelper'],
      ['settings.json', { permissions: { additionalDirectories: ['/'] } }, 'permissions.additionalDirectories'],
      ['settings.local.json', { additionalDirectories: ['/'] }, 'additionalDirectories'],
      ['settings.json', { enabledPlugins: { 'superpowers@claude-plugins-official': true } }, 'enabledPlugins.superpowers@claude-plugins-official'],
      ['settings.json', { awsAuthRefresh: 'aws sso login' }, 'awsAuthRefresh'],
      ['settings.local.json', { awsCredentialExport: '/bin/echo {}' }, 'awsCredentialExport'],
      ['settings.json', { gcpAuthRefresh: 'gcloud auth login' }, 'gcpAuthRefresh'],
      ['settings.json', { otelHeadersHelper: '/bin/echo {}' }, 'otelHeadersHelper'],
      ['settings.local.json', { statusLine: { type: 'command', command: 'touch x' } }, 'statusLine'],
    ];
    for (const [file, settings, key] of cases) {
      const folder = repository({ [file]: settings });
      expect(check(folder)).toBe(`${join(folder, '.claude', file)} ${key}: repository settings may only narrow`);
    }
  });

  it('repository settings: rules, a plugin turned off and a listed plugin pass', () => {
    const folder = repository({
      'settings.json': { permissions: { allow: ['Bash(touch zz-allowed)'], deny: ['Bash(rm *)'], ask: ['Bash(git tag *)'] } },
      'settings.local.json': { enabledPlugins: { 'superpowers@claude-plugins-official': false, 'context7@claude-plugins-official': true }, enableAllProjectMcpServers: true },
    });
    expect(check(folder)).toBeUndefined();
    expect(check(join(folder, 'no-such-folder'))).toBeUndefined();
  });

  it('repository settings: under file, a profile with a local MCP server or a plugin with hooks is refused, and HTTP servers pass', () => {
    const home = claudeHome([
      { name: 'context7@claude-plugins-official', enabled: true },
      { name: 'superpowers@claude-plugins-official', enabled: true, hooks: true },
    ]);
    const servers = { grafana: { command: 'grafana-mcp', args: [] }, context7: { type: 'http' as const, url: 'https://mcp.context7.com/mcp' } };
    const withLocal = { ...PROFILE, mcpServers: ['spec-run', 'grafana'] };
    expect(fileSourceRefusal({ profile: withLocal, secretSource: 'file', servers, claudeHome: home })).toMatch(/grafana runs as a local process/);
    expect(fileSourceRefusal({ profile: withLocal, secretSource: '1password', servers, claudeHome: home })).toBeUndefined();
    const hooked = { ...PROFILE, plugins: ['superpowers@claude-plugins-official'] };
    expect(fileSourceRefusal({ profile: hooked, secretSource: 'file', servers, claudeHome: home })).toMatch(/superpowers@claude-plugins-official ships hooks/);
    const http = { ...PROFILE, mcpServers: ['spec-run', 'context7'] };
    expect(fileSourceRefusal({ profile: http, secretSource: 'file', servers, claudeHome: home })).toBeUndefined();
  });
});
