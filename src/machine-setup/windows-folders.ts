import { existsSync } from 'node:fs';
import { type MachineContext, onPath, runTool } from './machine-context.ts';

const WINDOWS_SHELL = 'cmd.exe';
const PATH_CONVERTER = 'wslpath';
const LOCAL_APP_DATA_ECHO = ['/d', '/c', 'echo', '%LOCALAPPDATA%'];
const TO_LINUX_PATH = '-u';
const WINDOWS_PATH = /^[A-Za-z]:\\/;
const LINE_BREAK = /\r?\n/;
const WINDOWS_CALL_MS = 15_000;

function outputLines(output: string): string[] {
  return output.split(LINE_BREAK).map((line) => line.trim());
}

export function windowsLocalAppData(context: MachineContext, limitMs = WINDOWS_CALL_MS): string | undefined {
  const shell = onPath(context, WINDOWS_SHELL);
  const converter = onPath(context, PATH_CONVERTER);
  if (shell === undefined || converter === undefined) return undefined;
  const echoed = runTool(context, shell, LOCAL_APP_DATA_ECHO, { limitMs });
  const windowsPath = echoed.code === 0 ? outputLines(echoed.output).find((line) => WINDOWS_PATH.test(line)) : undefined;
  if (windowsPath === undefined) return undefined;
  const converted = runTool(context, converter, [TO_LINUX_PATH, windowsPath], { limitMs });
  const linuxPath = outputLines(converted.output)[0];
  return converted.code === 0 && linuxPath?.startsWith('/') && existsSync(linuxPath) ? linuxPath : undefined;
}
