export type Refusal = { kind: 'refuse'; reason: string };

export function refuse(reason: string): Refusal {
  return { kind: 'refuse', reason };
}
