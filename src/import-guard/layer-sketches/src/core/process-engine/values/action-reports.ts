export type ActionReport =
  | { readonly kind: 'done'; readonly line: string; readonly paths: readonly string[] }
  | { readonly kind: 'skipped' | 'failed'; readonly reason: string };

export type ActionAnchor =
  | { readonly kind: 'after-run' }
  | { readonly kind: 'before-item'; readonly sequence: string; readonly item: string };

export type ActionAttachment = { readonly key: string; readonly options: unknown; readonly anchor: ActionAnchor };
