export interface VersionHistory {
  branch(folder: string): Promise<string | undefined>;
  commitByPath(folder: string, paths: readonly string[], message: string): Promise<string>;
}
