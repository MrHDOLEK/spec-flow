export type HumanRequestKind = 'question' | 'permission' | 'decision' | 'words' | 'context-hand-off';

export type HumanRequest = {
  readonly id: string;
  readonly kind: HumanRequestKind;
  readonly subkind?: string | undefined;
  readonly text: string;
  readonly tags: readonly string[];
};

export type HumanRequestDraft = Omit<HumanRequest, 'id'>;

export type Answerer =
  | { readonly kind: 'agent-assumes' }
  | { readonly kind: 'agent-lists' }
  | { readonly kind: 'human'; readonly deadlineMinutes: number }
  | { readonly kind: 'stop'; readonly stop: string };

export type PolicyFacts<Place> = {
  readonly step: string;
  readonly stepIndex: number;
  readonly place: Place;
  readonly channel: 'terminal' | 'served' | 'none';
  readonly humanRound: boolean;
};
