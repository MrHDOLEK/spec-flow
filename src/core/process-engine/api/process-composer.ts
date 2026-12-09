import { type AnswerPolicy, type FloorCase, type Guard, type HumanFloor, type PermissionMode, permissionSettings, type ToolCallRule } from '../rules/index.ts';
import type { PlanNode } from '../planning/index.ts';
import { type ActionAttachment, type CallFacts, type ContextAttachment, ENGINE_SETTINGS, type OpeningFacts, type RequestRecord, type SettingsShape, type SubjectForm } from '../values/index.ts';
import type { ExecutionStorage } from '../storage/index.ts';
import type { AgentOperation } from './agent-operations.ts';

type EngineSettings = typeof ENGINE_SETTINGS;

type PermissionSettings = { readonly permissions: ReturnType<typeof permissionSettings> };

export type ProcessDefinition<Place, Traits, Settings extends SettingsShape = SettingsShape, State = unknown> = {
  readonly name: string;
  readonly state: ExecutionStorage<State> | undefined;
  readonly settings: Settings;
  readonly rules: readonly ToolCallRule<CallFacts>[];
  readonly permissions: readonly PermissionMode[];
  readonly answers: readonly AnswerPolicy<Place, Traits>[];
  readonly floor: HumanFloor<Place>;
  readonly floorCases: readonly FloorCase<Place>[];
  readonly guards: readonly Guard<OpeningFacts>[];
  readonly subjectForm: SubjectForm;
  readonly operations: readonly AgentOperation[];
  readonly requestRecord: RequestRecord<Place> | undefined;
  readonly steps: readonly PlanNode[];
  readonly contexts: readonly ContextAttachment[];
  readonly actions: readonly ActionAttachment[];
};

const NO_FLOOR = (): boolean => false;

const ANY_SUBJECT: SubjectForm = {
  holds: (text): text is string => typeof text === 'string' && text !== '',
  refusal: (text) => `not a subject: ${String(text)}`,
};

export class ProcessComposer<Place, Traits, Settings extends SettingsShape = EngineSettings, State = unknown> {
  readonly #parts: ProcessDefinition<Place, Traits, Settings, State>;

  private constructor(parts: ProcessDefinition<Place, Traits, Settings, State>) {
    this.#parts = parts;
  }

  static named<Place, Traits>(name: string): ProcessComposer<Place, Traits> {
    return new ProcessComposer<Place, Traits>({ name, state: undefined, settings: ENGINE_SETTINGS, rules: [], permissions: [], answers: [], floor: NO_FLOOR, floorCases: [], guards: [], subjectForm: ANY_SUBJECT, operations: [], requestRecord: undefined, steps: [], contexts: [], actions: [] });
  }

  settings<Added extends SettingsShape>(added: Added): ProcessComposer<Place, Traits, Settings & Added, State> {
    const taken = Object.keys(added).filter((key) => key in this.#parts.settings || key === 'permissions');
    if (taken.length > 0) throw new Error(`settings part ${taken.join(', ')} is listed twice`);
    return new ProcessComposer<Place, Traits, Settings & Added, State>({ ...this.#parts, settings: { ...this.#parts.settings, ...added } });
  }

  state<Stored>(storage: ExecutionStorage<Stored>): ProcessComposer<Place, Traits, Settings, Stored> {
    return new ProcessComposer<Place, Traits, Settings, Stored>({ ...this.#parts, state: storage });
  }

  rules(...rules: readonly ToolCallRule<CallFacts>[]): ProcessComposer<Place, Traits, Settings, State> {
    return new ProcessComposer({ ...this.#parts, rules: [...this.#parts.rules, ...rules] });
  }

  permissions(...modes: readonly PermissionMode[]): ProcessComposer<Place, Traits, Settings, State> {
    return new ProcessComposer({ ...this.#parts, permissions: [...this.#parts.permissions, ...modes] });
  }

  answers(...policies: readonly AnswerPolicy<Place, Traits>[]): ProcessComposer<Place, Traits, Settings, State> {
    return new ProcessComposer({ ...this.#parts, answers: [...this.#parts.answers, ...policies] });
  }

  floor(floor: HumanFloor<Place>, cases: readonly FloorCase<Place>[]): ProcessComposer<Place, Traits, Settings, State> {
    return new ProcessComposer({ ...this.#parts, floor, floorCases: cases });
  }

  guard(...guards: readonly Guard<OpeningFacts>[]): ProcessComposer<Place, Traits, Settings, State> {
    return new ProcessComposer({ ...this.#parts, guards: [...this.#parts.guards, ...guards] });
  }

  subjectForm(form: SubjectForm): ProcessComposer<Place, Traits, Settings, State> {
    return new ProcessComposer({ ...this.#parts, subjectForm: form });
  }

  operations(...operations: readonly AgentOperation[]): ProcessComposer<Place, Traits, Settings, State> {
    const names = [...this.#parts.operations, ...operations].map((operation) => operation.name);
    const twice = names.filter((name, at) => names.indexOf(name) !== at);
    if (twice.length > 0) throw new Error(`agent tool ${twice.join(', ')} is listed twice`);
    return new ProcessComposer({ ...this.#parts, operations: [...this.#parts.operations, ...operations] });
  }

  requestRecord(record: RequestRecord<Place>): ProcessComposer<Place, Traits, Settings, State> {
    return new ProcessComposer({ ...this.#parts, requestRecord: record });
  }

  step(...nodes: readonly PlanNode[]): ProcessComposer<Place, Traits, Settings, State> {
    return new ProcessComposer({ ...this.#parts, steps: [...this.#parts.steps, ...nodes] });
  }

  context(...attachments: readonly ContextAttachment[]): ProcessComposer<Place, Traits, Settings, State> {
    return new ProcessComposer({ ...this.#parts, contexts: [...this.#parts.contexts, ...attachments] });
  }

  after(...actions: readonly ActionAttachment[]): ProcessComposer<Place, Traits, Settings, State> {
    return new ProcessComposer({ ...this.#parts, actions: [...this.#parts.actions, ...actions] });
  }

  compose(): ProcessDefinition<Place, Traits, Settings & PermissionSettings, State> {
    const { settings, rules, permissions, answers, floorCases, guards, subjectForm, operations, steps, contexts, actions } = this.#parts;
    return Object.freeze({
      ...this.#parts,
      settings: Object.freeze({ ...settings, permissions: permissionSettings(permissions) }),
      rules: Object.freeze([...rules]),
      permissions: Object.freeze([...permissions]),
      answers: Object.freeze([...answers]),
      floorCases: Object.freeze([...floorCases]),
      guards: Object.freeze([...guards]),
      subjectForm: Object.freeze({ holds: (text: unknown): text is string => subjectForm.holds(text), refusal: (text: unknown) => subjectForm.refusal(text) }),
      operations: Object.freeze([...operations]),
      steps: Object.freeze([...steps]),
      contexts: Object.freeze([...contexts]),
      actions: Object.freeze([...actions]),
    });
  }
}
