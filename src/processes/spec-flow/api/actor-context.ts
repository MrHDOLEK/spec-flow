import type { ToolServerContext } from '../../../core/process-engine/io/index.ts';
import type { ActorContext } from './actor-operations.ts';
import type { SpecFlowPorts } from '../io/index.ts';
import type { AskHumanResult } from '../../../core/process-engine/values/index.ts';
import { askedQuestions, isSpecTraits, OWN_SCOPE_ROLES, type Spec } from '../values/index.ts';

export function ownerReply(result: AskHumanResult): string {
  return result.kind === 'answered' ? JSON.stringify(result.answers) : result.reply;
}

export function actorContextFor(server: ToolServerContext, flow: SpecFlowPorts, spec: Spec): ActorContext {
  return {
    flow,
    spec,
    actor: OWN_SCOPE_ROLES.has(server.role) ? server.role : server.stage,
    role: server.role,
    step: server.step,
    reviewsAtEnd: isSpecTraits(server.traits) && server.traits.reviewsAtEnd,
    redactor: server.redactor,
    writing: server.writing,
    wrote: server.wrote,
    askOwner: async (questions) => ownerReply(await server.askHuman(askedQuestions(questions))),
    stop: server.stop,
    ...(server.writeHandOff ? { writeHandOff: server.writeHandOff } : {}),
  };
}
