import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { MACHINE_KEYS } from '#adapters/settings-files';
import type { MachineSystem } from './machine-system.ts';

export type MachineKey = (typeof MACHINE_KEYS)[number];

export type KnownPlaces = Readonly<Record<MachineKey, readonly string[]>>;

type KnownTable = Partial<Record<MachineSystem, Partial<Record<MachineKey, unknown>>>>;

function pathList(value: unknown, where: string): readonly string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) throw new Error(`${where}: a list of paths`);
  return value;
}

export function knownPlaces(file: string, system: MachineSystem): KnownPlaces {
  const section = (parse(readFileSync(file, 'utf8')) as KnownTable)[system];
  if (section === undefined) throw new Error(`${file}: no section ${system}`);
  const entries = MACHINE_KEYS.map((key) => [key, pathList(section[key], `${file} ${system}.${key}`)] as const);
  return Object.fromEntries(entries) as KnownPlaces;
}
