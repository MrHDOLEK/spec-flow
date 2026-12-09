export type GuardVerdict = { readonly kind: 'pass' } | { readonly kind: 'refuse'; readonly reason: string };

export type BranchFacts = { readonly branch: string; readonly onDefault: boolean };

export type OpeningFacts = { readonly agentsAnswer: boolean; readonly branch: BranchFacts };
