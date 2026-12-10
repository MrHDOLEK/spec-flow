import { ENDED, STARTED } from '#engine/values';
import { LOG_WRITTEN, TOLD_WAITING } from './run-control-texts.ts';

export const RUN_EVENT_LINES = 200;

export const RUN_EVENT_BYTES = 64 * 1024;

export const RUN_EVENT_KINDS: readonly string[] = [STARTED, ENDED, TOLD_WAITING, LOG_WRITTEN];
