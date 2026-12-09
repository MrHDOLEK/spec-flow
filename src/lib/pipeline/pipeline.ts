export type Transformer<In, Out> = (input: In) => Out;

export type Stage<In, Out> = { readonly name: string; readonly apply: (input: In) => Out | Promise<Out> };

export interface StageObserver {
  started(stage: string): void;
  ended(stage: string): void;
  failed(stage: string, error: unknown): void;
}

export class StageRefused extends Error {
  readonly stage: string;
  readonly reason: string;

  constructor(stage: string, reason: string) {
    super(`${stage} refused: ${reason}`);
    this.name = 'StageRefused';
    this.stage = stage;
    this.reason = reason;
  }
}

export function refuseWhen<T>(name: string, refusal: Transformer<T, string | undefined>): Stage<T, T> {
  return {
    name,
    apply: (input) => {
      const reason = refusal(input);
      if (reason !== undefined) throw new StageRefused(name, reason);
      return input;
    },
  };
}

type AnyStage = Stage<unknown, unknown>;

const SILENT: StageObserver = { started: () => {}, ended: () => {}, failed: () => {} };

export class Pipeline<In, Out> {
  readonly #stages: readonly AnyStage[];

  private constructor(stages: readonly AnyStage[]) {
    this.#stages = stages;
  }

  static of<In, Out>(first: Stage<In, Out>): Pipeline<In, Out> {
    return new Pipeline<In, Out>([first as AnyStage]);
  }

  pipe<Next>(stage: Stage<Out, Next>): Pipeline<In, Next> {
    return new Pipeline<In, Next>([...this.#stages, stage as AnyStage]);
  }

  async run(input: In, observer: StageObserver = SILENT): Promise<Out> {
    let value: unknown = input;
    for (const stage of this.#stages) {
      observer.started(stage.name);
      try {
        value = await stage.apply(value);
      } catch (error) {
        observer.failed(stage.name, error);
        throw error;
      }
      observer.ended(stage.name);
    }
    return value as Out;
  }
}

export type ImmediateStage<In, Out> = { readonly name: string; readonly apply: Transformer<In, Out> };

type AnyImmediateStage = ImmediateStage<unknown, unknown>;

export class ImmediatePipeline<In, Out> {
  readonly #stages: readonly AnyImmediateStage[];

  private constructor(stages: readonly AnyImmediateStage[]) {
    this.#stages = stages;
  }

  static of<In, Out>(first: ImmediateStage<In, Out>): ImmediatePipeline<In, Out> {
    return new ImmediatePipeline<In, Out>([first as AnyImmediateStage]);
  }

  pipe<Next>(stage: ImmediateStage<Out, Next>): ImmediatePipeline<In, Next> {
    return new ImmediatePipeline<In, Next>([...this.#stages, stage as AnyImmediateStage]);
  }

  run(input: In, observer: StageObserver = SILENT): Out {
    let value: unknown = input;
    for (const stage of this.#stages) {
      observer.started(stage.name);
      try {
        value = stage.apply(value);
      } catch (error) {
        observer.failed(stage.name, error);
        throw error;
      }
      observer.ended(stage.name);
    }
    return value as Out;
  }
}
