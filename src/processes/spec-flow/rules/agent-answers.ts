import type { Answerer, HumanRequest, PolicyFacts } from '../../../core/process-engine/values/index.ts';
import { LISTED_STOP, REQUEST_KIND, type SpecPlace, type SpecTraits } from '../values/index.ts';
import { questionWaits, specFlowFloor } from './spec-flow-floor.ts';

export const HUMAN: Answerer = { kind: 'human' };

const AGENT_ASSUMES: Answerer = { kind: 'agent-assumes' };
const AGENT_LISTS: Answerer = { kind: 'agent-lists' };

type SpecAnswerer = (request: HumanRequest, at: PolicyFacts<SpecPlace>) => Answerer;

export function agentAnswerer(traits: SpecTraits): SpecAnswerer {
  const listedStop = traits.reviewsAtEnd ? AGENT_LISTS : HUMAN;
  return (request, at) => {
    if (specFlowFloor(request, at)) return HUMAN;
    if (request.kind === REQUEST_KIND.stop) return request.subkind === LISTED_STOP ? listedStop : HUMAN;
    return questionWaits(request, at) ? HUMAN : AGENT_ASSUMES;
  };
}
