import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parse, parseDocument } from 'yaml';
import { type ConfigurationPlaces, loadConfiguration } from './run-configuration.ts';
import { ConfigurationError } from './yaml-layer.ts';

const PATH_PART = /^[A-Za-z][A-Za-z0-9-]*$/;

export function configurationPath(text: string): string[] {
  const path = text.split('.');
  if (!path.every((part) => PATH_PART.test(part))) throw new ConfigurationError(`${text}: a path of names joined by dots`);
  return path;
}

function currentText(file: string): string {
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

function checkedUserText(places: ConfigurationPlaces, text: string): void {
  loadConfiguration(places, { userText: text, withoutRepository: true, withoutEnvironment: true });
}

function replaceFile(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const next = `${file}.next-${process.pid}`;
  writeFileSync(next, text, { mode: 0o600 });
  renameSync(next, file);
}

export function setUserValue(places: ConfigurationPlaces, file: string, pathText: string, valueText: string): void {
  const document = parseDocument(currentText(file), { version: '1.2', merge: false });
  document.setIn(configurationPath(pathText), parse(valueText, { version: '1.2' }));
  const text = document.toString();
  checkedUserText(places, text);
  replaceFile(file, text);
}

export type Editor = (file: string) => void;

export function editUserFile(places: ConfigurationPlaces, file: string, edit: Editor): void {
  mkdirSync(dirname(file), { recursive: true });
  const copy = `${file}.edit-${process.pid}.yaml`;
  writeFileSync(copy, currentText(file), { mode: 0o600 });
  try {
    edit(copy);
    const text = readFileSync(copy, 'utf8');
    checkedUserText(places, text);
    replaceFile(file, text);
  } finally {
    rmSync(copy, { force: true });
  }
}
