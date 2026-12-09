import { ExecutionOpening, type OpeningAnswer, type OpeningKind, type OpeningParts, type StoredRows } from '../runtime/index.ts';
import { lockPathOf } from '../values/index.ts';

export type ExecutionClaims<Row> = {
  readonly opening: ExecutionOpening<Row>;
  readonly lockFolder: string;
  readonly newId: (key: string) => string;
};

export type ClaimParts<Row> = OpeningParts<Row> & { readonly lockFolder: string; readonly newId: (key: string) => string };

export function executionClaims<Row>(parts: ClaimParts<Row>): ExecutionClaims<Row> {
  const { lockFolder, newId, ...opening } = parts;
  return { opening: new ExecutionOpening(opening), lockFolder, newId };
}

export function claimExecution<Row>(claims: ExecutionClaims<Row>, rows: StoredRows<Row>, key: string, kind: OpeningKind): Promise<OpeningAnswer<Row>> {
  return claims.opening.claim(rows, { key, lockPath: lockPathOf(claims.lockFolder, key), kind, newId: claims.newId(key) });
}
