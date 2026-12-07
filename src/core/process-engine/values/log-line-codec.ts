import type { Describable } from '../descriptions/index.ts';

type DatedLine = { readonly form: 'dated'; readonly stamp: string; readonly text: string };

type ProgressLine = {
  readonly form: 'progress';
  readonly stamp: string;
  readonly step: string;
  readonly branch?: string;
  readonly place?: string;
  readonly text: string;
};

type LineField = { readonly name: string; readonly value: string };

type FieldsLine = { readonly form: 'fields'; readonly stamp: string; readonly event: string; readonly fields: readonly LineField[] };

export type LogLine = DatedLine | ProgressLine | FieldsLine;

interface LogLineCodec extends Describable {
  read(text: string): LogLine | undefined;
  write(line: LogLine): string;
}

const DATED_LINE = /^- (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) — (.*)$/;
const PROGRESS_LINE = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) ([^\s/]+)(?:\/(\S+))? (\S+): (.*)$/;
const FIELDS_LINE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z) (\S+)(?: (.+))?$/;
const NEXT_FIELD = / (?=[a-z][a-z0-9-]*=)/;
const FIELD = /^([a-z][a-z0-9-]*)=(.*)$/;
const NO_PLACE = '-';

function readDated(text: string): DatedLine | undefined {
  const found = DATED_LINE.exec(text);
  if (!found) return undefined;
  const [, stamp = '', rest = ''] = found;
  return { form: 'dated', stamp, text: rest };
}

function readProgress(text: string): ProgressLine | undefined {
  const found = PROGRESS_LINE.exec(text);
  if (!found) return undefined;
  const [, stamp = '', step = '', branch, place = '', rest = ''] = found;
  return {
    form: 'progress',
    stamp,
    step,
    ...(branch === undefined ? {} : { branch }),
    ...(place === NO_PLACE ? {} : { place }),
    text: rest,
  };
}

function readField(text: string): LineField | undefined {
  const found = FIELD.exec(text);
  if (!found) return undefined;
  const [, name = '', value = ''] = found;
  return { name, value };
}

function readFields(text: string): FieldsLine | undefined {
  const found = FIELDS_LINE.exec(text);
  if (!found) return undefined;
  const [, stamp = '', event = '', rest] = found;
  const fields = rest === undefined ? [] : rest.split(NEXT_FIELD).map(readField);
  if (fields.some((field) => field === undefined)) return undefined;
  return { form: 'fields', stamp, event, fields: fields.filter((field) => field !== undefined) };
}

function written(line: LogLine): string {
  switch (line.form) {
    case 'dated':
      return `- ${line.stamp} — ${line.text}`;
    case 'progress': {
      const who = line.branch === undefined ? line.step : `${line.step}/${line.branch}`;
      return `${line.stamp} ${who} ${line.place ?? NO_PLACE}: ${line.text}`;
    }
    case 'fields':
      return [line.stamp, line.event, ...line.fields.map((field) => `${field.name}=${field.value}`)].join(' ');
  }
}

export const logLineCodec: LogLineCodec = {
  read: (text) => readDated(text) ?? readFields(text) ?? readProgress(text),
  write: written,
  describe: () => ({
    title: 'log lines',
    lines: ['- <stamp> — <text>', `<stamp> <step>[/<branch>] <place or ${NO_PLACE}>: <text>`, '<stamp> <event> <name>=<value> …'],
    parts: [],
  }),
};
