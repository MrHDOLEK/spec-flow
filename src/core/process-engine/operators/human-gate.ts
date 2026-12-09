export type GateAsked<Answer, Waiting = undefined> =
  | { readonly kind: 'answered'; readonly answer: Answer }
  | { readonly kind: 'away'; readonly waiting: Waiting };

export type GateParts<Answer, End, Waiting = undefined> = {
  ask(): Promise<GateAsked<Answer, Waiting>>;
  hold(waiting: Waiting): Promise<void>;
  held(waiting: Waiting): Promise<End>;
  passed(answer: Answer): Promise<End>;
};

export const GATE_AWAY: GateAsked<never> = { kind: 'away', waiting: undefined };

export class HumanGate<Answer, End, Waiting = undefined> {
  readonly name: string;
  readonly #parts: GateParts<Answer, End, Waiting>;

  constructor(name: string, parts: GateParts<Answer, End, Waiting>) {
    this.name = name;
    this.#parts = parts;
  }

  async pass(): Promise<End> {
    const asked = await this.#parts.ask();
    if (asked.kind === 'answered') return this.#parts.passed(asked.answer);
    await this.#parts.hold(asked.waiting);
    return this.#parts.held(asked.waiting);
  }
}
