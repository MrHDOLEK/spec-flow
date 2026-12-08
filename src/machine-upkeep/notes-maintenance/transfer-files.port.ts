export type TransferFiles = {
  filesUnder(folder: string): string[];
  replaceFile(path: string, content: string): void;
};
