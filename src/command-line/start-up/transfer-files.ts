import type { TransferFiles } from '#machine-upkeep/notes-maintenance';

export async function transferFiles(): Promise<TransferFiles> {
  const { filesUnder, replaceFile } = await import('#adapters/notes-folder');
  return { filesUnder, replaceFile };
}
