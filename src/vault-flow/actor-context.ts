import type { ActorServerContext } from '../core/process-engine/io/index.ts';
import type { ActorContext } from '../actor-operations/actor-scope.ts';
import type { FlowContext } from '../flow-record/flow-context.ts';
import type { Spec } from '../flow-record/spec-resolution.ts';
import type { AskOwnerResult } from '../core/process-engine/values/index.ts';
import { isSpecTraits } from '../processes/spec-flow/values/index.ts';

const OWN_SCOPES = new Set(['close', 'postmortem']);

export function ownerReply(result: AskOwnerResult): string {
  return result.kind === 'answered' ? JSON.stringify(result.answers) : result.reply;
}

export function actorContextFor(server: ActorServerContext, flow: FlowContext, spec: Spec): ActorContext {
  return {
    flow,
    spec,
    actor: OWN_SCOPES.has(server.role) ? server.role : server.actor,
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
