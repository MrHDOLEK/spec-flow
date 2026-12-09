import { SpanMeter } from '#bridges/trace-export';
import { processObjects } from '#command-line/start-up';
import { SPEC_TRACE_KEY } from '#processes/spec-flow/values';
import { studioMastra } from '#command-line/start-up';

export const mastra = await studioMastra({ objects: processObjects(), env: process.env, meter: new SpanMeter(SPEC_TRACE_KEY) });
