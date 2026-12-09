export type TestVerdict = { readonly kind: 'passed' } | { readonly kind: 'failed'; readonly lastLines: readonly string[] };
