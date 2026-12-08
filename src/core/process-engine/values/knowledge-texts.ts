export type ContextHit = {
  readonly name: string;
  readonly excerpt: string;
};

export type FoundText =
  | { readonly reads: 'excerpts'; text(hits: readonly ContextHit[]): string }
  | { readonly reads: 'names'; text(names: readonly string[]): string };

export type KnowledgeTexts = {
  readonly found: FoundText;
  noMatch(words: string): string;
  readonly noTopics: string;
  failed(reason: string): string;
};
