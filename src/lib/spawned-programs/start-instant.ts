import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const FIXED_CLOCK_SETTINGS: NodeJS.ProcessEnv = { PATH: '/usr/bin:/bin', LC_ALL: 'C', TZ: 'UTC' };
const START_TEXT = /^[A-Z][a-z]{2} ([A-Z][a-z]{2}) +(\d{1,2}) (\d{2}):(\d{2}):(\d{2}) (\d{4})$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MS_PER_SECOND = 1000;
const START_DRIFT_SECONDS = 5;

function instantOf(text: string): number | undefined {
  const found = START_TEXT.exec(text);
  if (found === null) return undefined;
  const [, month = '', day, hour, minute, second, year] = found;
  const monthIndex = MONTHS.indexOf(month);
  if (monthIndex < 0) return undefined;
  return Date.UTC(Number(year), monthIndex, Number(day), Number(hour), Number(minute), Number(second)) / MS_PER_SECOND;
}

export async function startedAt(pid: number): Promise<number | undefined> {
  if (!Number.isInteger(pid) || pid <= 0) return undefined;
  try {
    const { stdout } = await execFileAsync('/bin/ps', ['-p', String(pid), '-o', 'lstart='], { encoding: 'utf8', env: FIXED_CLOCK_SETTINGS });
    return instantOf(stdout.trim());
  } catch {
    return undefined;
  }
}

export function sameStart(first: number, second: number): boolean {
  return Math.abs(first - second) <= START_DRIFT_SECONDS;
}
