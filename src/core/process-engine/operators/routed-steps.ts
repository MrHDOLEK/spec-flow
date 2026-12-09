import type { BranchEnd } from './decided-loop.ts';

type Routed<Step> = { readonly kind: 'step'; readonly step: Step } | { readonly kind: 'ended' };

export type StepRoutes<Step, End> = {
  held(): Promise<BranchEnd<End>>;
  route(): Promise<Routed<Step>>;
  within(step: Step): boolean;
  take(step: Step): Promise<BranchEnd<End>>;
  ended(): End;
  beyond(): End;
};

export class RoutedSteps<Step, End> {
  readonly #routes: StepRoutes<Step, End>;

  constructor(routes: StepRoutes<Step, End>) {
    this.#routes = routes;
  }

  async steps(): Promise<End> {
    for (;;) {
      const held = await this.#routes.held();
      if (held.kind === 'ended') return held.end;
      const routed = await this.#routes.route();
      if (routed.kind === 'ended') return this.#routes.ended();
      if (!this.#routes.within(routed.step)) return this.#routes.beyond();
      const taken = await this.#routes.take(routed.step);
      if (taken.kind === 'ended') return taken.end;
    }
  }
}
