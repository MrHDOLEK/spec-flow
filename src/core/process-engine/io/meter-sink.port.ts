import type { SubjectMeterEvent } from '../values/index.ts';

export type MeterSink = (event: SubjectMeterEvent) => void;
