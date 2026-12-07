export type TextClock = {
  now(): string;
  today(): string;
};

function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

export function localDay(date: Date): string {
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
}

export function localTime(date: Date, withSeconds = false): string {
  const seconds = withSeconds ? `:${twoDigits(date.getSeconds())}` : '';
  return `${localDay(date)} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}${seconds}`;
}

export const systemTextClock: TextClock = {
  now: () => localTime(new Date()),
  today: () => localDay(new Date()),
};
