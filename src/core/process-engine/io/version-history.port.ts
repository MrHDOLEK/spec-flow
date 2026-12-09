export type HistoryPlace = {
  readonly top: string;
  readonly branch: string | undefined;
};

export type WorkingCopy = {
  readonly path: string;
  readonly branch: string | undefined;
};

export type HistoryRefusal = string | undefined;

export interface VersionHistory {
  placeOf(folder: string): Promise<HistoryPlace | undefined>;
  defaultBranch(folder: string): Promise<string>;
  commonFolder(folder: string): Promise<string | undefined>;
  workingCopies(folder: string): Promise<readonly WorkingCopy[]>;
  branches(folder: string): Promise<readonly string[]>;
  branchExists(folder: string, branch: string): Promise<boolean>;
  isAncestor(folder: string, ancestor: string, descendant: string): Promise<boolean>;
  deleteBranch(folder: string, branch: string): Promise<HistoryRefusal>;
  filesAt(folder: string, branch: string, path: string): Promise<readonly string[]>;
  fileAt(folder: string, branch: string, path: string): Promise<string | undefined>;
  hasChanges(folder: string, paths?: readonly string[]): Promise<boolean>;
  commitPaths(folder: string, paths: readonly string[], message: string): Promise<HistoryRefusal>;
  addWorkingCopy(folder: string, branch: string, path: string, from?: string): Promise<HistoryRefusal>;
  checkOutWorkingCopy(folder: string, branch: string, path: string): Promise<HistoryRefusal>;
  removeWorkingCopy(folder: string, path: string): Promise<HistoryRefusal>;
}
