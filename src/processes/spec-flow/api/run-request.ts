import { z } from 'zod';
import type { HostedStepTable } from '../../../core/process-engine/api/index.ts';
import type { DocumentsBackendKind, SequenceFacts } from '../../../core/process-engine/values/index.ts';
import { ARCHIVE_FACT, archivePlaceRefusal, backendChanged, isRunStep, notesFolderChanged, type RunSnapshot, specIdSchema, vaultChanged } from '../values/index.ts';

export const runRequestSchema = z.object({
  specId: specIdSchema,
  kind: z.enum(['start', 'resume']).default('start'),
  auto: z.boolean().optional(),
  autonomy: z.string().optional(),
  acceptLines: z.boolean().optional(),
  answers: z
    .object({
      [ARCHIVE_FACT.chosen]: z.boolean().optional(),
      [ARCHIVE_FACT.place]: z.string().refine((place) => archivePlaceRefusal(place) === undefined, { message: 'the archive place leaves the notes' }).optional(),
    })
    .optional(),
});

export type RunRequest = {
  specId: string;
  kind: 'start' | 'resume';
  auto?: boolean | undefined;
  autonomy?: string | undefined;
  acceptLines?: boolean | undefined;
  answers?: SequenceFacts | undefined;
};

export const SPEC_RUN_STEPS: HostedStepTable<RunRequest> = { requestSchema: runRequestSchema, drives: isRunStep, subjectOf: (request) => request.specId };

export type RunNotesPlace = { readonly notesBackend: DocumentsBackendKind; readonly notesFolder: string; readonly vaultName: string };

export function notesPlaceChange(specId: string, suspended: RunSnapshot, now: RunNotesPlace): string | undefined {
  if (suspended.notesBackend !== undefined && suspended.notesBackend !== now.notesBackend) return backendChanged(specId, suspended.notesBackend, now.notesBackend);
  if (suspended.notesFolder !== undefined && suspended.notesFolder !== now.notesFolder) return notesFolderChanged(specId, suspended.notesFolder, now.notesFolder);
  if (suspended.vaultName !== undefined && suspended.vaultName !== now.vaultName) return vaultChanged(specId, suspended.vaultName, now.vaultName);
  return undefined;
}
