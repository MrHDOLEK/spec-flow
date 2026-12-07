export type HandOffNotes = {
  locked<T>(actor: string, work: () => Promise<T>): Promise<T>;
  noteText(actor: string): Promise<string | undefined>;
  setSection(actor: string, section: 'Work', body: string): Promise<void>;
  noteLog(actor: string, line: string): Promise<void>;
};
