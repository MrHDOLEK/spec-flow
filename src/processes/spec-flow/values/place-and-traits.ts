export type SpecPlace = { readonly waitFor: readonly string[] };

export type SpecTraits = { readonly reviewsAtEnd: boolean; readonly opensPullRequest: boolean };

export function isSpecTraits(traits: unknown): traits is SpecTraits {
  if (typeof traits !== 'object' || traits === null) return false;
  return 'reviewsAtEnd' in traits && typeof traits.reviewsAtEnd === 'boolean' && 'opensPullRequest' in traits && typeof traits.opensPullRequest === 'boolean';
}
