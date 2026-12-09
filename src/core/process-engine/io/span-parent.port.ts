declare const SPAN_PARENT: unique symbol;

export type SpanParent = { readonly [SPAN_PARENT]: 'span parent' };
