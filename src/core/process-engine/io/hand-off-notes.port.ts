export type HandOffNotes = {
  locked<T>(document: string, work: () => Promise<T>): Promise<T>;
  noteText(document: string): Promise<string | undefined>;
  setSection(document: string, section: string, body: string): Promise<void>;
  noteLog(document: string, line: string): Promise<void>;
};
