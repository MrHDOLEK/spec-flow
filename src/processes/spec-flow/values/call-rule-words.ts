export const GIT_DRY_RUN = '--dry-run';

export const GH_RUN_DOWNLOAD = 'run download';

export const GH_READ_GROUPS: readonly string[] = ['issue', 'pr', 'run', 'release', 'repo', 'label'];

export const GH_PLACEHOLDER_REPOSITORY = '{owner}/{repo}';

export const GH_API_OWN_REPOSITORY = "gh api reaches only the run's own repository: repos/<owner>/<name>/…";

export const GH_SHOW_TOKEN = "--show-token prints the owner's token";

export const GH_AUTH_STATUS_TOKEN = "gh auth status -t prints the owner's token";

export const OUTSIDE_ALONE_AND_PLAIN = 'git push, fetch, ls-remote and gh run outside the sandbox, so the run takes them only alone and plain';

export const GIT_PULL_REFUSAL = 'git pull writes the work tree outside the sandbox: use git fetch, then git merge';

export function ghOutsideRead(path: string): string {
  return `${path} is outside the places the actor reads, and gh would read it outside the sandbox`;
}

export function ghAuthChange(action: string): string {
  return `gh auth ${action} reads or changes the owner's token`;
}

export function ghOtherRepository(option: string): string {
  return `${option} names another repository; gh works on the run's own repository`;
}

export function notOwnRepository(target: string): string {
  return `${target} is not the run's own repository`;
}

export function notInOwnRepository(url: string): string {
  return `${url} is not in the run's own repository`;
}

export function notOwnWorkTree(shellCwd: string): string {
  return `run it from the actor's own work tree, not ${shellCwd}`;
}

export const RUN_PROGRAM = 'spec-run';

export const RUN_PROGRAM_CALL = 'spec-run is the run itself; an actor never calls it';

export const SECRET_STORE_CALL = 'op is the secret store; an actor never calls it';

export const NIX_SHELL_RUN = '--run';

export const LS_REMOTE_PROGRAM_REFUSAL = '-u names a program to run';

export function markerChange(marker: string): string {
  return `${marker} marks the run; an actor never changes it`;
}

export function unreadableUrl(url: string): string {
  return `a URL the run cannot read: ${url}`;
}

export function fetchedGitHost(host: string): string {
  return `a git host: ${host}`;
}

export function publicWebScheme(scheme: string): string {
  return `a scheme the public web entry does not open: ${scheme}`;
}

export function remoteOutsideHosts(name: string): string {
  return `the remote ${name} does not point to a git host over https or ssh, so its hooks or helper could run outside the sandbox`;
}

export function localRemote(target: string): string {
  return `${target} is a local repository or a remote helper, whose code would run outside the sandbox`;
}

export function lfsConfigHeld(config: string): string {
  return `the work tree holds ${config}, which can send git-lfs traffic to another host outside the sandbox`;
}
