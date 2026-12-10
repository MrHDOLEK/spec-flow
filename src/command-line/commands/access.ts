import { parsedArguments } from '#lib/command-help';
import { ACTOR_NAMES, DESK_KEY } from '#processes/spec-flow/api';
import { type AccessList, accessList, type AccessName } from '../start-up/index.ts';
import { type CliCommand, type CliCommandSpec, EXIT, UsageError } from './cli-command.ts';

const ACCESS_NAMES: readonly AccessName[] = [...ACTOR_NAMES, DESK_KEY];

function isAccessName(name: string): name is AccessName {
  return (ACCESS_NAMES as readonly string[]).includes(name);
}

function listText(name: string, values: readonly string[]): string {
  return `${name}: ${values.length > 0 ? values.join(', ') : 'none'}`;
}

function textLines(list: AccessList): string[] {
  return [
    `access: ${list.actor}`,
    `runner: ${list.runner}`,
    `account: ${list.account}`,
    ...(list.model === undefined ? [] : [`model: ${list.model}`]),
    ...(list.effort === undefined ? [] : [`effort: ${list.effort}`]),
    `sandbox: ${list.sandbox} (${list.sandboxOrigin})`,
    `permission mode: ${list.permissionMode}`,
    ...(list.refused === undefined ? [] : [`refused at launch: ${list.refused}`]),
    listText('tools', list.tools),
    listText('allow', list.allow),
    listText('ask', list.ask),
    listText('deny', list.deny),
    ...list.settingsDeny.map((entry) => listText(`deny in ${entry.file}`, entry.deny)),
    listText('write', list.write),
    listText('read', list.read),
    listText('denied reads', list.denyRead),
    listText('denied writes', list.denyWrite),
    listText('domains', list.domains),
    ...(list.webFetch === undefined ? [] : [`WebFetch: ${list.webFetch}`]),
    listText('outside the sandbox', list.outside),
    listText('browser hosts', list.browserHosts),
    ...list.servers.map((server) => `server: ${server.name} (${server.kind})${server.tools === undefined ? '' : `: ${server.tools.join(', ')}`}`),
    listText('plugins', list.plugins),
    listText('skills', list.skills),
    listText('environment', list.environment),
    listText('secrets', list.secrets),
    ...(list.sshKey === undefined ? [] : [`ssh key: ${list.sshKey.name} ${list.sshKey.fingerprint}`]),
  ];
}

const spec: CliCommandSpec = {
  name: 'access',
  group: 'Inspect',
  headline: 'Show what one actor may read, write, reach and load.',
  description:
    'Lists the runner, the account, the sandbox, the tools, the reads, the writes, the hosts, the servers, the plugins and the skills of one actor or the desk. No process starts. It names secrets, never their values.',
  arguments: [{ name: 'actor', description: 'The actor or the desk to show.', required: true, choices: ACCESS_NAMES }],
  options: [{ name: 'json', type: 'boolean', description: 'Print the list as JSON.' }],
  examples: [
    { command: 'spec-run access developer', description: 'Show what the developer may read, write and open.' },
    { command: 'spec-run access qa --json', description: 'Print the access of qa as JSON.' },
    { command: 'spec-run access desk', description: 'Show what the desk may read and reach.' },
  ],
};

export const command: CliCommand = {
  spec,
  run: async (args, deps) => {
    const parsed = parsedArguments(spec, args);
    const [actor, ...extra] = parsed.positionals;
    if (actor === undefined || extra.length > 0 || !isAccessName(actor)) throw new UsageError(`access takes one of ${ACCESS_NAMES.join(', ')}`);
    const list = await accessList({ env: deps.env, cwd: deps.cwd }, actor);
    if (parsed.flag('json') === true) deps.print(JSON.stringify(list, null, 2));
    else for (const line of textLines(list)) deps.print(line);
    return EXIT.done;
  },
};
