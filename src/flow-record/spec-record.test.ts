import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { specOf } from '#adapters/spec-files';
import type { Documents } from '#engine/io';
import { MemoryDocuments } from '#engine/io/documents.fixture.ts';
import { scratchFlow } from './scratch-flow.fixture.ts';
import { type FlowRecord, vaultSpecRecord } from '#processes/spec-flow/io';
import { specRecordsContract } from '#processes/spec-flow/io/spec-records.contract.ts';

const SPEC_FILE = 'ZZ-1-a-test.md';
const SPEC_TEXT = ['---', 'id: ZZ-1', 'title: a test', 'step: analyst', 'status: todo', '---', '', '## Log', ''].join('\n');

function scratchRecord(documents?: Documents): FlowRecord {
  const flow = scratchFlow();
  onTestFinished(() => rmSync(flow.folder, { recursive: true, force: true }));
  const ports = { ...flow.ports, documents: documents ?? flow.ports.documents };
  const specPath = join(flow.specRoot, SPEC_FILE);
  writeFileSync(specPath, SPEC_TEXT);
  const spec = specOf(ports, specPath, SPEC_TEXT);
  mkdirSync(join(flow.vaultFolder, spec.ticketFolder), { recursive: true });
  return vaultSpecRecord(ports, spec);
}

specRecordsContract('vaultSpecRecord on the guarded folder vault', () => scratchRecord());
specRecordsContract('vaultSpecRecord on MemoryDocuments', () => scratchRecord(new MemoryDocuments()));
