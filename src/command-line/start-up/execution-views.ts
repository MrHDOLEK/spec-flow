import { screenOf } from '#lib/command-help';
import type { ExecutionViewFactory, ViewRow } from '#engine/api';
import type { Redactor } from '#lib/secret-redaction';
import { type StderrRoute, VIEW_STAGE } from './stderr-route.ts';

type MenuCommand = import('#bridges/terminal-view').MenuCommand;
type ExecutionView = ReturnType<ExecutionViewFactory>;

export type ViewTexts = { readonly commands?: readonly MenuCommand[] | undefined; readonly replyKey?: string | undefined; readonly shownKinds?: Readonly<Record<string, string>> | undefined; readonly whoText?: ((row: ViewRow) => string) | undefined; readonly noColor?: boolean | undefined };

export type ViewRoute = { readonly route: StderrRoute; readonly stateFolder: string; readonly specId: string };

type FullViewOptions = ViewTexts & { promptLine: boolean; redactor: Redactor; route?: ViewRoute | undefined };

export function viewTexts(texts: ViewTexts): ViewTexts {
  return {
    ...(texts.commands === undefined ? {} : { commands: texts.commands }),
    ...(texts.replyKey === undefined ? {} : { replyKey: texts.replyKey }),
    ...(texts.shownKinds === undefined ? {} : { shownKinds: texts.shownKinds }),
    ...(texts.whoText === undefined ? {} : { whoText: texts.whoText }),
    ...(texts.noColor === undefined ? {} : { noColor: texts.noColor }),
  };
}

export function noColorOf(env: Readonly<Record<string, string | undefined>>): boolean {
  return !screenOf(process.stdout, env).colour;
}

export async function lineExecutionView(print: (line: string) => void): Promise<ExecutionViewFactory> {
  const { lineView } = await import('#bridges/terminal-view');
  return lineView(print);
}

async function routeLogged({ stateFolder, specId }: ViewRoute, redactor: Redactor): Promise<(line: string) => void> {
  const { ProgressPrinter, progressLogPath } = await import('#adapters/progress-log-file');
  const printer = new ProgressPrinter({ logPath: progressLogPath(stateFolder, specId), print: () => {}, redactor });
  return (line) => printer.logged(VIEW_STAGE, line);
}

export async function fullExecutionView(options: FullViewOptions): Promise<ExecutionViewFactory> {
  const { terminalView } = await import('#bridges/terminal-view');
  const { lineOrigin } = await import('#adapters/progress-log-file');
  const { route, promptLine, redactor } = options;
  const shown: { view?: ExecutionView } = {};
  const routed = route === undefined ? {} : route.route.routedView({ logged: await routeLogged(route, redactor), show: (line) => shown.view?.show({ kind: 'line', line }) });
  const factory = terminalView({ promptLine, redactor, lineOrigin, ...viewTexts(options), ...routed });
  return (prompts) => {
    shown.view = factory(prompts);
    return shown.view;
  };
}
