export { fieldOf, frontmatterHas, linesOf, mapFrontmatter, readSpecLines, withFlags, writeSpecLines } from './spec-file.ts';
export type { LocatedSpec } from './spec-location.ts';
export { locateSpec, specKnown } from './spec-location.ts';
export type { Spec } from './spec-resolution.ts';
export { INDEX_MARKER, SPEC_CARD, hook, resolveSpec, specCards, specCheck, specFileIn, specOf, specRelativePath, vaultOpen } from './spec-resolution.ts';
export { DEDICATED_LINE, dedicatedBranchOf, markDedicated, worktreeWanted } from './worktree-lines.ts';
export { DiskRepositoryFiles } from './repository-files.ts';
export { diskSpecFiles } from './disk-spec-files.ts';
