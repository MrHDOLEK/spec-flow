import { type MachineContext, onPath, runTool } from './machine-context.ts';

const WINDOWS_SHELL = 'cmd.exe';
const PATH_CONVERTER = 'wslpath';
const LOCAL_APP_DATA_ECHO = ['/d', '/c', 'echo', '%LOCALAPPDATA%'];
const TO_LINUX_PATH = '-u';
const WINDOWS_PATH = /^[A-Za-z]:\\/;
const LINE_BREAK = /\r?\n/;

function outputLines(output: string): string[] {
  return output.split(LINE_BREAK).map((line) => line.trim());
}

export function windowsLocalAppData(context: MachineContext): string | undefined {
  const shell = onPath(context, WINDOWS_SHELL);
  const converter = onPath(context, PATH_CONVERTER);
  if (shell === undefined || converter === undefined) return undefined;
  const windowsPath = outputLines(runTool(context, shell, LOCAL_APP_DATA_ECHO).output).find((line) => WINDOWS_PATH.test(line));
  if (windowsPath === undefined) return undefined;
  const converted = runTool(context, converter, [TO_LINUX_PATH, windowsPath]);
  const linuxPath = outputLines(converted.output)[0];
  return converted.code === 0 && linuxPath?.startsWith('/') ? linuxPath : undefined;
}
