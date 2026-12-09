export async function notesIndexFailed(): Promise<(error: unknown) => boolean> {
  const { NotesIndexFailure } = await import('../../adapters/notes-search-index/index.ts');
  return (error) => error instanceof NotesIndexFailure;
}
