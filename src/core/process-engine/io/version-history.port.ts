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
  hasChanges(folder: string, paths?: readonly string[]): Promise<boolean>;
  commitPaths(folder: string, paths: readonly string[], message: string): Promise<HistoryRefusal>;
  addWorkingCopy(folder: string, branch: string, path: string): Promise<HistoryRefusal>;
  removeWorkingCopy(folder: string, path: string): Promise<HistoryRefusal>;
}
