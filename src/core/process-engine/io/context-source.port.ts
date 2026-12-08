export type ContextHit = {
  readonly name: string;
  readonly excerpt: string;
};

export interface ContextSource {
  search(words: string): Promise<readonly ContextHit[]>;
  read(name: string): Promise<string | undefined>;
  topics(): Promise<readonly string[]>;
}
