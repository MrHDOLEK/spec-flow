import { type AnswerResult, LINE_TAKEN, type StartRequestBody, type PromptAnswer, type ViewEvent } from '#engine/values';
import type { ExecutionView, ExecutionViewFactory } from '#engine/io';
import { isModeSwitchLine, withEngineKeys } from '#processes/spec-flow/values';
import { isLocalHost, notLocal, urlHost } from './local-hosts.ts';

const EVENT_END = '\n\n';
const DATA = 'data: ';

export const SERVE_TOKEN_NAME = 'SPEC_RUN_SERVE_TOKEN';

export type ServerPaths = { readonly executions: string; readonly workflow: string };

export type RunClientOptions = { url: string; token: string; specId: string; paths: ServerPaths };

export class ServerRefused extends Error {}

export class ServerGone extends ServerRefused {}

export type StartAnswer = { kind: 'refused' | 'gone'; message: string } | { kind: 'ended'; status: string; reason?: string };

export type StartedRun = { runId: string; answer: Promise<StartAnswer> };

type RunResult = { status?: string; reason?: string; stop?: string; detail?: string; message?: string };

type StartBody = { status?: string; result?: RunResult; error?: { message?: string } | string };

function endReason(result: RunResult | undefined): string | undefined {
  if (result?.reason !== undefined || result?.stop === undefined) return result?.reason;
  return [result.stop, result.detail].filter((part) => part).join(': ');
}

async function startAnswer(response: Response): Promise<StartAnswer> {
  const body = (await response.json().catch(() => undefined)) as StartBody | undefined;
  const error = typeof body?.error === 'string' ? body.error : body?.error?.message;
  if (!response.ok) return { kind: 'refused', message: `the server refused the start: ${response.status} ${error ?? ''}`.trim() };
  if (body?.status === 'failed') return { kind: 'refused', message: error ?? 'the run failed' };
  if (body?.result?.status === 'refused') return { kind: 'refused', message: body.result.message ?? 'the run was refused' };
  const reason = endReason(body?.result);
  return { kind: 'ended', status: body?.result?.status ?? body?.status ?? 'unknown', ...(reason === undefined ? {} : { reason }) };
}

const ANSWER_LINES: Record<Exclude<AnswerResult['kind'], 'taken' | 'refused'>, string> = {
  'answered-before': 'another client answered this prompt first',
  'unknown-prompt': 'the run holds no such prompt now',
};

function viewEvent(data: string): ViewEvent {
  const event = withEngineKeys(JSON.parse(data)) as ViewEvent;
  if (event.kind === 'row' && typeof event.row.lastEventAt === 'string') event.row.lastEventAt = new Date(event.row.lastEventAt);
  return event;
}

export class RunClient {
  readonly #options: RunClientOptions;
  #answered = false;

  constructor(options: RunClientOptions) {
    const host = urlHost(options.url);
    if (!isLocalHost(host)) throw new ServerRefused(notLocal(host, 'the server URL host'));
    this.#options = options;
  }

  #gone(): ServerGone {
    const url = this.#options.url;
    return new ServerGone(this.#answered ? `the run server at ${url} is gone` : `no run server answers at ${url}`);
  }

  async #call(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<Response> {
    const response = await fetch(`${this.#options.url}${path}`, {
      method: init.method ?? 'GET',
      headers: { authorization: `Bearer ${this.#options.token}`, 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    }).catch((error: unknown) => {
      throw init.signal?.aborted ? error : this.#gone();
    });
    this.#answered = true;
    if (response.status === 401 || response.status === 403) throw new ServerRefused(`the server refused ${path}: ${response.status}`);
    return response;
  }

  get #spec(): string {
    return `${this.#options.paths.executions}/${encodeURIComponent(this.#options.specId)}`;
  }

  async answer(promptId: string, answer: PromptAnswer): Promise<AnswerResult> {
    const response = await this.#call(`${this.#spec}/prompts/${encodeURIComponent(promptId)}`, { method: 'POST', body: answer });
    return (await response.json()) as AnswerResult;
  }

  async line(line: string): Promise<string> {
    const response = await this.#call(`${this.#spec}/lines`, { method: 'POST', body: { line } });
    return ((await response.json()) as { reply: string }).reply;
  }

  async interrupt(owner: string): Promise<string> {
    const response = await this.#call(`${this.#spec}/interrupt`, { method: 'POST', body: { owner } });
    return ((await response.json()) as { reply: string }).reply;
  }

  async switchMode(): Promise<string> {
    const response = await this.#call(`${this.#spec}/mode`, { method: 'POST', body: {} });
    return ((await response.json()) as { reply: string }).reply;
  }

  async start(request: StartRequestBody): Promise<StartedRun> {
    const { subject, ...choice } = request;
    const created = (await (await this.#call(`${this.#options.paths.workflow}/create-run`, { method: 'POST', body: {} })).json()) as { runId: string };
    const answer = this.#call(`${this.#options.paths.workflow}/start-async?runId=${encodeURIComponent(created.runId)}`, { method: 'POST', body: { inputData: { specId: subject, ...choice } } })
      .then(startAnswer)
      .catch((error: unknown): StartAnswer => (error instanceof ServerGone ? { kind: 'gone', message: error.message } : { kind: 'refused', message: String(error) }));
    return { runId: created.runId, answer };
  }

  async events(signal: AbortSignal, show: (event: ViewEvent) => void): Promise<void> {
    const response = await this.#call(`${this.#spec}/progress`, { signal });
    const reader = response.body?.getReader();
    if (!reader) return;
    const decoder = new TextDecoder();
    let rest = '';
    try {
      for (;;) {
        const { done, value } = await reader.read().catch((error: unknown) => {
          throw signal.aborted ? error : this.#gone();
        });
        if (done) return;
        rest += decoder.decode(value, { stream: true });
        let end = rest.indexOf(EVENT_END);
        while (end >= 0) {
          const block = rest.slice(0, end);
          rest = rest.slice(end + EVENT_END.length);
          for (const line of block.split('\n')) if (line.startsWith(DATA)) show(viewEvent(line.slice(DATA.length)));
          end = rest.indexOf(EVENT_END);
        }
      }
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }
}

export type AttachOptions = { client: RunClient; view: ExecutionViewFactory; signal: AbortSignal; start?: StartRequestBody };

export async function attachRun(options: AttachOptions): Promise<void> {
  const { client } = options;
  const following = new AbortController();
  const stopFollowing = () => following.abort();
  options.signal.addEventListener('abort', stopFollowing, { once: true });
  let refusal: string | undefined;
  let view: ExecutionView | undefined;
  const say = (line: string) => view?.show({ kind: 'line', line });
  view = options.view({
    answer: (promptId, answer) => {
      client
        .answer(promptId, answer)
        .then((result) => {
          if (result.kind === 'refused') say(result.message);
          else if (result.kind !== 'taken') say(ANSWER_LINES[result.kind]);
        })
        .catch((error: unknown) => say(String(error)));
    },
    idleLine: (line) => {
      client
        .line(line)
        .then((reply) => {
          if (reply !== LINE_TAKEN) say(reply);
        })
        .catch((error: unknown) => say(String(error)));
    },
    interrupt: (owner) => {
      client
        .interrupt(owner)
        .then(say)
        .catch((error: unknown) => say(String(error)));
    },
    switchMode: () => {
      client
        .switchMode()
        .then((reply) => {
          if (!isModeSwitchLine(reply)) say(reply);
        })
        .catch((error: unknown) => say(String(error)));
    },
  });
  try {
    if (options.start) {
      const started = await client.start(options.start);
      void started.answer.then((answer) => {
        if (answer.kind === 'ended') {
          say(`run ${started.runId} ended: ${[answer.status, answer.reason].filter((part) => part !== undefined).join(': ')}`);
          return;
        }
        refusal = answer.message;
        if (answer.kind === 'refused') say(`run ${started.runId} refused: ${answer.message}`);
        following.abort();
      });
    }
    await client.events(following.signal, (event) => view?.show(event)).catch((error: unknown) => {
      if (!following.signal.aborted) throw error;
    });
    if (refusal !== undefined) throw new ServerRefused(refusal);
  } finally {
    options.signal.removeEventListener('abort', stopFollowing);
    view.close();
  }
}
