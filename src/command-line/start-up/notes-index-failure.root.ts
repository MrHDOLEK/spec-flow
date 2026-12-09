export async function notesIndexFailed(): Promise<(error: unknown) => boolean> {
  const { NotesIndexFailure } = await import('#adapters/notes-search-index');
  return (error) => error instanceof NotesIndexFailure;
}
