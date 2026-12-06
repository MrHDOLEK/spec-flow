export interface Redactor {
  remember(name: string, value: string): void;
  redact(text: string): string;
  openSecretStart(text: string): number;
}
