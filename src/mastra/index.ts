import { SpanMeter } from '../bridges/trace-export/index.ts';
import { processObjects } from '../command-line/start-up/index.ts';
import { SPEC_TRACE_KEY } from '../processes/spec-flow/values/index.ts';
import { studioMastra } from '../command-line/start-up/index.ts';

export const mastra = await studioMastra({ objects: processObjects(), env: process.env, meter: new SpanMeter(SPEC_TRACE_KEY) });
