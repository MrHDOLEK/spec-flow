const STORED_KEYS: ReadonlyMap<string, string> = new Map([
  ['subject', 'specId'],
  ['rowId', 'runId'],
  ['agentKey', 'owner'],
  ['stage', 'actor'],
  ['lane', 'slice'],
  ['shortForm', 'summary'],
  ['humanText', 'ownerText'],
  ['humanLabel', 'ownerLabel'],
  ['humanDescription', 'ownerDescription'],
]);

const ENGINE_KEYS: ReadonlyMap<string, string> = new Map([...STORED_KEYS].map(([engine, stored]) => [stored, engine]));

function renamedKeys(value: unknown, names: ReadonlyMap<string, string>): unknown {
  if (Array.isArray(value)) return value.map((item: unknown) => renamedKeys(item, names));
  if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [names.get(key) ?? key, renamedKeys(item, names)]));
}

export function withStoredKeys(value: unknown): unknown {
  return renamedKeys(value, STORED_KEYS);
}

export function withEngineKeys(value: unknown): unknown {
  return renamedKeys(value, ENGINE_KEYS);
}
