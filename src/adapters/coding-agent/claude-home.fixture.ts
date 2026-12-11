import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CARRIED_SKILLS, skillsIn } from './held-skills.fixture.ts';

export type PluginSpec = { name: string; enabled: boolean; hooks?: boolean };

export function claudeHome(plugins: PluginSpec[], settings: Record<string, unknown> = {}, skills: readonly string[] = CARRIED_SKILLS): string {
  const home = mkdtempSync(join(tmpdir(), 'spec-run-claude-home-'));
  mkdirSync(join(home, 'plugins'), { recursive: true });
  skillsIn(join(home, 'skills'), skills);
  const installed: Record<string, { installPath: string; version: string }[]> = {};
  for (const plugin of plugins) {
    const folder = join(home, 'plugins', 'cache', plugin.name.replace('@', '-'));
    mkdirSync(join(folder, '.claude-plugin'), { recursive: true });
    writeFileSync(join(folder, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: plugin.name.split('@')[0] }));
    if (plugin.hooks) {
      mkdirSync(join(folder, 'hooks'), { recursive: true });
      writeFileSync(join(folder, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { SessionStart: [] } }));
    }
    installed[plugin.name] = [{ installPath: folder, version: '1' }];
  }
  writeFileSync(join(home, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: installed }));
  writeFileSync(
    join(home, 'settings.json'),
    JSON.stringify({
      permissions: { deny: ['Bash(git push --force *)'], ask: ['Bash(gh pr merge *)'], defaultMode: 'auto' },
      hooks: { Stop: [{ hooks: [{ type: 'command', command: 'true' }] }] },
      env: { DISABLE_TELEMETRY: '1' },
      model: 'opus',
      enabledPlugins: Object.fromEntries(plugins.map((plugin) => [plugin.name, plugin.enabled])),
      ...settings,
    }),
  );
  return home;
}
