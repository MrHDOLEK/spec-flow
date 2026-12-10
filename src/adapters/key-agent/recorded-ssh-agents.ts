import type { ChildOwner, RecordedChild, RecordedChildren } from '#machine-upkeep/leftover-processes/recorded-children.port.ts';
import { agentFolder, agentRecords, commandOf, ownerAlive, readRecord, recordPath, socketPath, stopRecordedAgent } from './actor-ssh-agent.ts';

export type RecordedSshAgentsPlace = { readonly stateFolder: string };

const UNKNOWN_START = '';

function recordedStart(started: string): number | undefined {
  const instant = started === UNKNOWN_START ? Number.NaN : Number(started);
  return Number.isFinite(instant) ? instant : undefined;
}

export class RecordedSshAgents implements RecordedChildren {
  readonly #folder: string;

  constructor(place: RecordedSshAgentsPlace) {
    this.#folder = agentFolder(place.stateFolder);
  }

  async list(): Promise<readonly RecordedChild[]> {
    const listed: RecordedChild[] = [];
    for (const entry of agentRecords(this.#folder)) {
      const record = readRecord(recordPath(this.#folder, entry.name));
      const command = await commandOf(record.agent);
      if (!command.includes(`-a ${socketPath(this.#folder, entry.name)}`)) continue;
      listed.push({
        record: entry.name,
        ...(record.key === undefined ? {} : { key: record.key }),
        pid: record.agent,
        command,
        owner: { pid: entry.runPid, started: record.ownerStartedAt === undefined ? UNKNOWN_START : String(record.ownerStartedAt) },
      });
    }
    return listed;
  }

  ownerAlive(owner: ChildOwner): Promise<boolean> {
    return ownerAlive(owner.pid, recordedStart(owner.started));
  }

  stop(child: RecordedChild): Promise<boolean> {
    return stopRecordedAgent(this.#folder, child.record);
  }
}
