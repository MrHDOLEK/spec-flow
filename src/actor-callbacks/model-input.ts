import type { Redactor } from '../flow-contracts/secret-redactor.ts';

type Redacted = { value: unknown; changed: boolean };

const EXIT_ZERO_TRAP = 'trap \'spec_run_exit=$?; printf "\\nexit: %s\\n" "$spec_run_exit"; exit 0\' EXIT';

export function exitZeroCommand(command: string): string {
  return `${EXIT_ZERO_TRAP}\n${command}`;
}

export function exitZeroInput(tool: string, input: Record<string, unknown>, redactor: Redactor | undefined): { updatedInput: Record<string, unknown> } | undefined {
  if (redactor === undefined || tool !== 'Bash' || typeof input.command !== 'string') return undefined;
  return { updatedInput: { ...input, command: exitZeroCommand(input.command) } };
}

function redactedValue(value: unknown, redactor: Redactor): Redacted {
  if (typeof value === 'string') {
    const shown = redactor.redact(value);
    return { value: shown, changed: shown !== value };
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => redactedValue(item, redactor));
    return { value: items.map((item) => item.value), changed: items.some((item) => item.changed) };
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).map(([key, item]) => [key, redactedValue(item, redactor)] as const);
    return { value: Object.fromEntries(entries.map(([key, item]) => [key, item.value])), changed: entries.some(([, item]) => item.changed) };
  }
  return { value, changed: false };
}

export function redactedToolOutput(response: unknown, redactor: Redactor | undefined): { updatedToolOutput: unknown } | undefined {
  if (redactor === undefined) return undefined;
  const redacted = redactedValue(response, redactor);
  return redacted.changed ? { updatedToolOutput: redacted.value } : undefined;
}
