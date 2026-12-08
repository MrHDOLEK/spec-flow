import type { AnswerPolicy, FloorCase, HumanFloor, PermissionMode, ToolCallRule } from '../rules/index.ts';
import type { CallFacts } from '../values/index.ts';

export type ProcessDefinition<Place, Traits> = {
  readonly name: string;
  readonly rules: readonly ToolCallRule<CallFacts>[];
  readonly permissions: readonly PermissionMode[];
  readonly answers: readonly AnswerPolicy<Place, Traits>[];
  readonly floor: HumanFloor<Place>;
  readonly floorCases: readonly FloorCase<Place>[];
};

const NO_FLOOR = (): boolean => false;

export class ProcessComposer<Place, Traits> {
  readonly #parts: ProcessDefinition<Place, Traits>;

  private constructor(parts: ProcessDefinition<Place, Traits>) {
    this.#parts = parts;
  }

  static named<Place, Traits>(name: string): ProcessComposer<Place, Traits> {
    return new ProcessComposer<Place, Traits>({ name, rules: [], permissions: [], answers: [], floor: NO_FLOOR, floorCases: [] });
  }

  rules(...rules: readonly ToolCallRule<CallFacts>[]): ProcessComposer<Place, Traits> {
    return new ProcessComposer({ ...this.#parts, rules: [...this.#parts.rules, ...rules] });
  }

  permissions(...modes: readonly PermissionMode[]): ProcessComposer<Place, Traits> {
    return new ProcessComposer({ ...this.#parts, permissions: [...this.#parts.permissions, ...modes] });
  }

  answers(...policies: readonly AnswerPolicy<Place, Traits>[]): ProcessComposer<Place, Traits> {
    return new ProcessComposer({ ...this.#parts, answers: [...this.#parts.answers, ...policies] });
  }

  floor(floor: HumanFloor<Place>, cases: readonly FloorCase<Place>[]): ProcessComposer<Place, Traits> {
    return new ProcessComposer({ ...this.#parts, floor, floorCases: cases });
  }

  compose(): ProcessDefinition<Place, Traits> {
    const { rules, permissions, answers, floorCases } = this.#parts;
    return Object.freeze({
      ...this.#parts,
      rules: Object.freeze([...rules]),
      permissions: Object.freeze([...permissions]),
      answers: Object.freeze([...answers]),
      floorCases: Object.freeze([...floorCases]),
    });
  }
}
