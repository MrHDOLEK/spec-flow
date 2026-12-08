export type HumanRequest = {
  readonly kind: string;
  readonly subkind?: string | undefined;
  readonly text: string;
  readonly tags: readonly string[];
};

export type Answerer = { readonly kind: 'agent-assumes' } | { readonly kind: 'agent-lists' } | { readonly kind: 'human' };

export type PolicyFacts<Place> = {
  readonly step: string;
  readonly stepIndex: number;
  readonly place: Place;
  readonly humanRound: boolean;
};
