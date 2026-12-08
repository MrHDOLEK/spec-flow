import { executionStatusOf, type StatusFacts, type StatusFields } from '../reducers/index.ts';
import type { RunStatus } from '../values/index.ts';

export type StatusParts<Row> = {
  readonly rows: { every(): Promise<readonly Row[]> };
  readonly keyOf: (row: Row) => string;
  readonly fields: (row: Row) => StatusFields;
  readonly facts: StatusFacts;
};

const OVER: readonly RunStatus[] = ['success', 'ended'];

export class ExecutionStatus<Row> {
  readonly #parts: StatusParts<Row>;

  constructor(parts: StatusParts<Row>) {
    this.#parts = parts;
  }

  async live(): Promise<string[]> {
    const { rows, keyOf, fields, facts } = this.#parts;
    const latest = new Map<string, Row>();
    for (const row of await rows.every()) latest.set(keyOf(row), row);
    return [...latest].filter(([, row]) => !OVER.includes(executionStatusOf(fields(row), facts))).map(([key]) => key);
  }
}
