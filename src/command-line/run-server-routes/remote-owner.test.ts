import { describe, expect, it } from 'vitest';
import type { ViewEvent } from '#engine/api';
import { RemoteOwnerTerminal } from './remote-owner.ts';

const HOST_LINE = 'desk: sandbox host, no OS sandbox, the write denies hold';

function followed(terminal: RemoteOwnerTerminal): ViewEvent[] {
  const events: ViewEvent[] = [];
  terminal.follow((event) => events.push(event));
  return events;
}

describe('desk replay', () => {
  it('desk replay: attach gets the last side-turn state of the desk when it starts to follow', () => {
    const terminal = new RemoteOwnerTerminal({ specId: 'ZZ-4', questionMinutes: 10 });
    terminal.showSideTurn(true);
    terminal.showSideTurn(false);
    terminal.showSideTurn(true);

    const events = followed(terminal);

    expect(events).toEqual([{ kind: 'side-turn', busy: true }]);
  });

  it('desk replay: attach gets the open agent panes, and not the pane of an agent that is done', () => {
    let now = 0;
    const terminal = new RemoteOwnerTerminal({ specId: 'ZZ-4', questionMinutes: 10, now: () => now });
    terminal.showPaneOpened('analyst');
    terminal.showPaneOpened('S1');
    terminal.showDone('analyst');
    now = 120_000;

    const events = followed(terminal);

    expect(events).toEqual([{ kind: 'pane-opened', agentKey: 'S1' }]);
  });

  it('desk replay: attach gets a done sign only while it is under 60 seconds old', () => {
    let now = 0;
    const terminal = new RemoteOwnerTerminal({ specId: 'ZZ-4', questionMinutes: 10, now: () => now });
    terminal.showDone('analyst');
    now = 30_000;
    terminal.showDone('S1');
    now = 61_000;

    const events = followed(terminal);

    expect(events).toEqual([{ kind: 'done', agentKey: 'S1' }]);
  });

  it("desk replay: an agent's next started row clears its done sign, and a later line of the old row keeps it", () => {
    const at = new Date(0);
    const terminal = new RemoteOwnerTerminal({ specId: 'ZZ-4', questionMinutes: 10, now: () => 0 });
    terminal.showDone('analyst');
    terminal.showDone('researcher');
    terminal.progress({ at, subject: 'ZZ-4', stage: 'researcher', step: 'work', what: 'ended: cost $0.10' });
    terminal.progress({ at, subject: 'ZZ-4', stage: 'analyst', step: 'clarify', what: 'started: session s-2' });

    const events = followed(terminal).filter((event) => event.kind === 'done');

    expect(events).toEqual([{ kind: 'done', agentKey: 'researcher' }]);
  });

  it("desk replay: the desk's host line reaches a follower as one line event and makes no row", () => {
    const terminal = new RemoteOwnerTerminal({ specId: 'ZZ-4', questionMinutes: 10 });
    const live = followed(terminal);

    terminal.print(HOST_LINE);
    const joined = followed(terminal);

    expect(live).toEqual([{ kind: 'line', line: HOST_LINE }]);
    expect(joined).toEqual([]);
    expect(terminal.meters()).toEqual([]);
  });
});
