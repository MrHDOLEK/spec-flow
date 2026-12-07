import type { MeterEvent, RunMeterEvent } from '../values/index.ts';

export type MeterSink = (event: MeterEvent) => void;

export type RunMeterSink = (event: RunMeterEvent) => void;
