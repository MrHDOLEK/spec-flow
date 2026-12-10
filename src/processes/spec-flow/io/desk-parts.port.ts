import type { AgentRunner } from '#engine/io';
import type { AgentProfile, LaunchLevel } from '#engine/values';
import type { DeskSettings } from '../values/index.ts';

export type DeskPrint = (line: string) => void;

export type OpenedDesk = Pick<DeskSettings, 'stallMinutes' | 'turnsPerRun'> & {
  readonly runner: AgentRunner;
  readonly profile: AgentProfile;
  readonly cwd: string;
  readonly launch: LaunchLevel;
  release(): Promise<void>;
};

export interface DeskParts {
  open(print: DeskPrint): Promise<OpenedDesk>;
}
