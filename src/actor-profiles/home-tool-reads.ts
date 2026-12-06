import { join } from 'node:path';

export type ClosedToolFolder = { folder: string; open: readonly string[] };

const WHOLE_TOOL_READS = [['.gitconfig'], ['.config', 'git'], ['.config', 'nixpkgs'], ['.local', 'bin'], ['.local', 'state', 'nix'], ['.nix-profile'], ['.nix-defexpr']];
const TOOL_FOLDERS_OPEN_IN_PART: ReadonlyArray<{ folder: string; open: readonly string[] }> = [
  { folder: '.nvm', open: ['versions'] },
  { folder: '.npm', open: ['_cacache'] },
  { folder: '.cache', open: ['nix'] },
];

export function homeToolReads(home: string): string[] {
  return [
    ...WHOLE_TOOL_READS.map((parts) => join(home, ...parts)),
    ...TOOL_FOLDERS_OPEN_IN_PART.flatMap(({ folder, open }) => open.map((part) => join(home, folder, part))),
  ];
}

export function closedToolFolders(home: string): ClosedToolFolder[] {
  return TOOL_FOLDERS_OPEN_IN_PART.map(({ folder, open }) => ({ folder: join(home, folder), open }));
}
