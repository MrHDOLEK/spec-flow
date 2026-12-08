import type { TransferFiles } from '../../machine-upkeep/notes-maintenance/index.ts';

export async function transferFiles(): Promise<TransferFiles> {
  const { filesUnder, replaceFile } = await import('../../adapters/notes-folder/index.ts');
  return { filesUnder, replaceFile };
}
