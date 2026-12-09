export const HOST_AS_ROOT = 'the sandbox kind host does not run as root or under sudo: start spec-run as a normal user of the virtual machine';

export function dockerOnRunner(profile: string, runner: string): string {
  return `the profile ${profile} names the sandbox kind docker, and its runner ${runner} does not run in docker: name local or host`;
}
