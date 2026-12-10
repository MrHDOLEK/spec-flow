import type { ExecutionView, ExecutionViewFactory, HumanChannel, HumanControls, IdleLine } from '#engine/io';
import type { ChosenAnswer, ModeName, OpenPrompt, PermissionAnswer, ProgramState, PromptAnswer, ShownPermission, ShownQuestion, TranscriptEvent, ViewEvent } from '#engine/values';

export type ViewChannelOptions = { subject?: string; view: ExecutionViewFactory };

type OpenAnswer = { resolve(answer: PromptAnswer): void; reject(error: Error): void };

export class ViewChannel implements HumanChannel {
  readonly present = true;
  readonly #factory: ExecutionViewFactory;
  #view: ExecutionView | undefined;
  readonly #subject: string;
  readonly #open = new Map<string, OpenAnswer>();
  #idle: IdleLine | undefined;
  #controls: HumanControls | undefined;
  #count = 0;
  #closed = false;

  constructor(options: ViewChannelOptions) {
    this.#subject = options.subject ?? '';
    this.#factory = options.view;
  }

  listen(idle: IdleLine): void {
    this.#idle = idle;
    if (!this.#closed) this.#opened();
  }

  print(line: string): void {
    this.show({ kind: 'line', line });
  }

  show(event: ViewEvent): void {
    if (!this.#closed) this.#opened().show(event);
  }

  transcript(event: TranscriptEvent): void {
    this.show(event);
  }

  control(controls: HumanControls): void {
    this.#controls = controls;
  }

  showMode(mode: ModeName): void {
    this.show({ kind: 'mode', mode });
  }

  showTitle(text: string): void {
    this.show({ kind: 'title', text });
  }

  showState(state: ProgramState): void {
    if (!this.#closed) this.#opened().showState?.(state);
  }

  showDone(agentKey: string): void {
    this.show({ kind: 'done', agentKey });
  }

  showPaneOpened(agentKey: string): void {
    this.show({ kind: 'pane-opened', agentKey });
  }

  showSideTurn(busy: boolean): void {
    this.show({ kind: 'side-turn', busy });
  }

  async words(asker: string, signal: AbortSignal): Promise<string> {
    const answer = await this.#ask((id) => ({ id, subject: this.#subject, agentKey: asker, kind: 'words' }), signal);
    if (answer.kind !== 'words') throw new Error(`no words for ${asker}`);
    return answer.words;
  }

  async choose(question: ShownQuestion, signal: AbortSignal, asker = ''): Promise<ChosenAnswer> {
    const answer = await this.#ask((id) => ({ id, subject: this.#subject, agentKey: asker, kind: 'question', questions: [question] }), signal);
    const chosen = answer.kind === 'question' ? answer.answers[0] : undefined;
    if (!chosen) throw new Error(`no answer to ${question.id}`);
    return chosen;
  }

  async allowOrDeny(permission: ShownPermission, minutes: number, signal: AbortSignal, asker = ''): Promise<PermissionAnswer> {
    const answer = await this.#ask((id) => ({ id, subject: this.#subject, agentKey: asker, kind: 'permission', permission, minutes }), signal);
    if (answer.kind !== 'permission') throw new Error(`no answer to the permission for ${permission.tool}`);
    return answer.answer;
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    const open = [...this.#open.values()];
    this.#open.clear();
    for (const waiting of open) waiting.reject(new Error('the terminal closed'));
    this.#view?.close();
  }

  #opened(): ExecutionView {
    this.#view ??= this.#factory({
      answer: (id, answer) => this.#answered(id, answer),
      idleLine: (line) => this.#idle?.(line),
      interrupt: (asker) => {
        const reply = this.#controls?.interrupt(asker);
        if (reply !== undefined) this.print(reply);
      },
      switchMode: () => this.#controls?.switchMode(),
    });
    return this.#view;
  }

  #ask(prompt: (id: string) => OpenPrompt, signal: AbortSignal): Promise<PromptAnswer> {
    if (this.#closed) return Promise.reject(new Error('the terminal is closed'));
    if (signal.aborted) return Promise.reject(new Error('aborted'));
    this.#count += 1;
    const id = `p${this.#count}`;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        this.#settle(id);
        reject(new Error('aborted'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.#open.set(id, {
        resolve: (answer) => {
          signal.removeEventListener('abort', onAbort);
          resolve(answer);
        },
        reject: (error) => {
          signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      });
      this.show({ kind: 'prompt', prompt: prompt(id) });
    });
  }

  #answered(id: string, answer: PromptAnswer): void {
    const open = this.#open.get(id);
    if (!open) return;
    this.#settle(id);
    open.resolve(answer);
  }

  #settle(id: string): void {
    this.#open.delete(id);
    this.show({ kind: 'prompt-closed', id });
  }
}
