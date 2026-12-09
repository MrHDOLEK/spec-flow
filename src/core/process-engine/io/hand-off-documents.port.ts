export type HandOffDocuments = {
  locked<T>(document: string, work: () => Promise<T>): Promise<T>;
  documentText(document: string): Promise<string | undefined>;
  setSection(document: string, section: string, body: string): Promise<void>;
  documentLog(document: string, line: string): Promise<void>;
};
