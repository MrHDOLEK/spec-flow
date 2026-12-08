import type { ActorServerContext } from '../../../core/process-engine/io/index.ts';
import type { ActorContext } from '../../../actor-operations/actor-scope.ts';
import type { SpecFlowPorts } from '../io/index.ts';
import type { AskOwnerResult } from '../../../core/process-engine/values/index.ts';
import { isSpecTraits, OWN_SCOPE_ROLES, type Spec } from '../values/index.ts';

export function ownerReply(result: AskOwnerResult): string {
  return result.kind === 'answered' ? JSON.stringify(result.answers) : result.reply;
}

export function actorContextFor(server: ActorServerContext, flow: SpecFlowPorts, spec: Spec): ActorContext {
  return {
    flow,
    spec,
    actor: OWN_SCOPE_ROLES.has(server.role) ? server.role : server.actor,
    role: server.role,
    step: server.step,
    reviewsAtEnd: isSpecTraits(server.traits) && server.traits.reviewsAtEnd,
    redactor: server.redactor,
    writing: server.writing,
    wrote: server.wrote,
    askOwner: async (questions) => ownerReply(await server.askOwner(questions)),
    stop: server.stop,
    ...(server.writeHandOff ? { writeHandOff: server.writeHandOff } : {}),
  };
}
