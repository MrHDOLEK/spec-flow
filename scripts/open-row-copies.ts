import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { installPath } from '#lib/install-root';
import { namesIn, redactedRow, type RowCopy, type StoredRow } from '../src/run-continuity/open-row-copies/row-redaction.ts';
import { xdgFolders } from '#lib/xdg-folders';

const OWNER_FOLDERS = xdgFolders(process.env, homedir());
const LIVE_STORE = join(OWNER_FOLDERS.state, 'spec-run', 'spec-run.db');
const NAMES_FILE = join(OWNER_FOLDERS.configuration, 'spec-run', 'sf1-redaction-names.txt');
const COPIES_FOLDER = installPath('src', 'run-continuity', 'open-row-copies');
const SQLITE_SHELL = 'sqlite3';

const OPEN_ROWS = `SELECT run_id, spec_id, status, pid, data, updated_at FROM spec_run_snapshots AS row
WHERE status NOT IN ('success', 'ended')
  AND updated_at = (SELECT max(updated_at) FROM spec_run_snapshots WHERE spec_id = row.spec_id)
ORDER BY spec_id`;

function readOnlyUrl(store: string): string {
  return `${pathToFileURL(store).href}?mode=ro`;
}

function openRows(store: string): StoredRow[] {
  const answer = spawnSync(SQLITE_SHELL, ['-readonly', '-json', readOnlyUrl(store), OPEN_ROWS], { encoding: 'utf8' });
  if (answer.status !== 0) throw new Error(`open-row-copies: sqlite3 could not read the store: ${answer.stderr.trim()}`);
  const text = answer.stdout.trim();
  return text === '' ? [] : (JSON.parse(text) as StoredRow[]);
}

function redactionNames(namesFile: string): string[] {
  const names = readFileSync(namesFile, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return [...names, homedir()];
}

function copyText(copy: RowCopy, names: readonly string[]): string {
  const text = `${JSON.stringify(copy, null, 2)}\n`;
  const leaked = namesIn(text, names);
  if (leaked.length > 0) throw new Error(`open-row-copies: the copy of ${copy.spec_id} still holds ${leaked.length} name(s) of the names file`);
  return text;
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const { values } = parseArgs({ options: { store: { type: 'string' }, names: { type: 'string' }, into: { type: 'string' } } });
  const store = values.store ?? LIVE_STORE;
  const names = redactionNames(values.names ?? NAMES_FILE);
  const into = values.into === undefined ? COPIES_FOLDER : resolve(values.into);
  mkdirSync(into, { recursive: true });
  for (const copy of openRows(store).map(redactedRow)) {
    writeFileSync(join(into, `${copy.spec_id}.json`), copyText(copy, names));
    process.stdout.write(`${copy.spec_id}: ${copy.status}, copied\n`);
  }
}
