import { type Actor, ACTORS } from './actor-names.ts';
import { isActor } from './note-format.ts';

export type RunStep = Actor | 'close' | 'postmortem';

export type NextActor = Actor | 'close' | 'closed';

export type StepStatus = { step: string; status: string };

export function actorAfter(actor: Actor): Actor | 'close' {
  const index = ACTORS.indexOf(actor);
  return ACTORS[index + 1] ?? 'close';
}

export function nextActor(place: StepStatus, finished: (actor: Actor) => boolean): NextActor {
  if (place.status === 'done') return 'closed';
  if (place.status === 'todo') return isActor(place.step) ? place.step : 'analyst';
  if (place.step === 'done') return 'close';
  if (!isActor(place.step)) return 'analyst';
  if (place.status === 'blocked') return place.step;
  if (finished(place.step)) return actorAfter(place.step);
  return place.step;
}

export function isRunStep(id: string): id is RunStep {
  return isActor(id) || id === 'close' || id === 'postmortem';
}

export function orderIndex(step: RunStep): number {
  if (step === 'close') return ACTORS.length;
  if (step === 'postmortem') return ACTORS.length + 1;
  return ACTORS.indexOf(step);
}
