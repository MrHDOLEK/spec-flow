import { closeSync, openSync, readSync, writeSync } from 'node:fs';

const TERMINAL = '/dev/tty';
const ANSWER_BYTES = 4096;

function choiceOf(answer: string, choices: readonly string[]): string | undefined {
  if (answer === '') return undefined;
  const number = Number(answer);
  return Number.isInteger(number) && number >= 1 && number <= choices.length ? choices[number - 1] : answer;
}

export function terminalAnswer(question: string, choices: readonly string[]): string | undefined {
  const terminal = openSync(TERMINAL, 'r+');
  try {
    const listed = choices.map((choice, index) => `  ${index + 1}. ${choice}\n`).join('');
    writeSync(terminal, `${question}\n${listed}a number, a path, or nothing to leave it open: `);
    const buffer = Buffer.alloc(ANSWER_BYTES);
    const size = readSync(terminal, buffer);
    return choiceOf(buffer.toString('utf8', 0, size).trim(), choices);
  } finally {
    closeSync(terminal);
  }
}
