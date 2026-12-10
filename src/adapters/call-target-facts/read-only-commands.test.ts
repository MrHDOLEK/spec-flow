import { describe, expect, it } from 'vitest';
import { decideCall } from '#processes/spec-flow/rules';
import { callPolicy, policyPlace } from './call-policy.fixture.ts';
import { bashReadOnly } from '#processes/spec-flow/rules';

describe('callback: read-only list', () => {
  it('callback: read-only list: git config from the command line, the environment, an output file or an external diff is not a read', () => {
    const runsCode = [
      "git -c core.fsmonitor='touch /tmp/pwn' status",
      "git -c core.pager='sh -c id' log",
      'git --config-env=core.pager=EVIL log',
      'git --exec-path=./x log',
      'GIT_EXTERNAL_DIFF=./x.sh git diff',
      'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.fsmonitor GIT_CONFIG_VALUE_0=id git status',
      'PAGER=./x git log',
      'GIT_PAGER=./x git log',
      "LESSOPEN='|./x %s' less notes.txt",
      'HOME=/tmp/x git log',
      'git diff --output=/tmp/x',
      'git log --output=notes.txt',
      'git log --output notes.txt',
      'git diff --ext-diff',
      'git grep -O./x pattern',
      'git grep --open-files-in-pager=./x pattern',
    ];
    expect(runsCode.filter((command) => bashReadOnly(command))).toEqual([]);
  });

  it('callback: read-only list: sed, awk, rg, sort, tree and xxd forms that run code or write are not reads', () => {
    const runsCode = [
      "sed 's/.*/id/e' f",
      "sed '1e id' f",
      "sed -n 's/a/b/w out.txt' f",
      "sed -e 's/a/b/' -e 'w out.txt' f",
      'sed -f script.sed f',
      'awk -f prog.awk f',
      "awk '@include \"x\"' f",
      'rg --pre ./x pattern',
      'rg --pre=./x pattern',
      'sort --compress-program=./x big.txt',
      'sort --compress-program ./x big.txt',
      'tree -o out.txt',
      'tree -R -H . .',
      'xxd a.bin b.txt',
      'xxd -c 16 a.bin b.txt',
    ];
    expect(runsCode.filter((command) => bashReadOnly(command))).toEqual([]);
  });

  it('callback: read-only list: a command name with a slash is matched as written, and only the system folders count', () => {
    expect(bashReadOnly('./tools/cat README.md')).toBe(false);
    expect(bashReadOnly('tools/git log')).toBe(false);
    expect(bashReadOnly('/tmp/x/cat README.md')).toBe(false);
    expect(bashReadOnly('/usr/bin/git log -1')).toBe(true);
    expect(bashReadOnly('/bin/cat README.md')).toBe(true);
  });

  it('callback: read-only list: gh auth status never shows the token', () => {
    expect(bashReadOnly('gh auth status --show-token')).toBe(false);
    expect(bashReadOnly('gh auth status -t')).toBe(false);
    expect(bashReadOnly('gh auth status')).toBe(true);
  });

  it('callback: read-only list: a command substitution in the body of an unquoted here-document is checked', () => {
    expect(bashReadOnly('cat <<EOF\n$(touch /tmp/pwn)\nEOF')).toBe(false);
    expect(bashReadOnly('cat <<EOF\n`touch /tmp/pwn`\nEOF')).toBe(false);
    expect(bashReadOnly('cat <<EOF\nnow $(date +%F)\nEOF')).toBe(true);
    expect(bashReadOnly("cat <<'EOF'\n$(touch /tmp/pwn)\nEOF")).toBe(true);
    expect(bashReadOnly('cat <<\\EOF\n$(touch /tmp/pwn)\nEOF')).toBe(true);
  });

  it('callback: read-only list: the plain reads stay reads', () => {
    const reads = [
      'LC_ALL=C /bin/date +%F',
      "sed -n '1,40p' test.sh",
      "sed -n '/^## What/,/^## /p' shell.md",
      "sed -E 's/a+/b/g;s/c/d/2' f",
      "sed ':a;N;$!ba;s/\\n/ /g' f",
      'sed -ne 5p f',
      'xxd a.bin',
      'xxd -l 64 a.bin',
      'tree -L 2',
      'sort -u f',
      'rg -n pattern src',
      "awk -v n=2 '{print $n}' f",
      'git diff --stat main...HEAD',
      'git --version',
    ];
    expect(reads.filter((command) => !bashReadOnly(command))).toEqual([]);
  });

  it('callback: read-only list: an allow rule does not pass a git or pager variable set before the command', () => {
    const policy = callPolicy(policyPlace(), { allow: ['Bash(git diff *)', 'Bash(git status *)', 'Bash(date *)'] });
    expect(decideCall('Bash', { command: 'GIT_EXTERNAL_DIFF=./x.sh git diff' }, policy).kind).toBe('ask');
    expect(decideCall('Bash', { command: 'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.fsmonitor GIT_CONFIG_VALUE_0=id git status' }, policy).kind).toBe('ask');
    expect(decideCall('Bash', { command: 'LC_ALL=C git diff --stat' }, policy).kind).toBe('pass');
    expect(decideCall('Bash', { command: 'PAGER=./x git diff' }, policy).kind).toBe('ask');
    expect(decideCall('Bash', { command: 'FROM=a TO=b date +%F' }, policy).kind).toBe('pass');
  });

  it('callback: read-only list: an allow rule meets a command name with a slash only from the system folders', () => {
    const policy = callPolicy(policyPlace(), { allow: ['Bash(git add *)'] });
    expect(decideCall('Bash', { command: './evil/git add x' }, policy).kind).toBe('ask');
    expect(decideCall('Bash', { command: '/usr/bin/git add x' }, policy).kind).toBe('pass');
  });
});

describe('read-only commands: a configured program folder counts as a system folder', () => {
  const programs = '/home/linuxbrew/.linuxbrew/bin';

  it('reads a command in a configured program folder as its twin in a fixed system folder', () => {
    const verdicts = {
      configured: bashReadOnly(`${programs}/rg TODO src`, [programs]),
      unconfigured: bashReadOnly(`${programs}/rg TODO src`),
      homebrew: bashReadOnly('/opt/homebrew/bin/rg TODO src'),
      twin: bashReadOnly('/usr/bin/grep TODO src'),
    };

    expect(verdicts).toEqual({ configured: true, unconfigured: false, homebrew: false, twin: true });
  });

  it('passes the call in a launch whose policy names the folder, and asks without it', () => {
    const place = policyPlace();
    const command = { command: `${programs}/rg TODO src` };

    const verdicts = [decideCall('Bash', command, callPolicy(place, { programFolders: [programs] })), decideCall('Bash', command, callPolicy(place))];

    expect(verdicts.map((verdict) => verdict.kind)).toEqual(['pass', 'ask']);
  });
});
