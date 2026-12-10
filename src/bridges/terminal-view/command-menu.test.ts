import { describe, expect, it } from 'vitest';
import { lineOrigin, progressLine, showProgress } from '#adapters/progress-log-file';
import { SecretRedactor } from '#lib/secret-redaction';
import { type MenuCommand, terminalView, ViewChannel } from './index.ts';
import { ENTER, ESCAPE, ScreenStandIn, settled, SHIFT_ENTER, shows, TAB } from './screen-stand-in.fixture.ts';

const AT = new Date(2026, 11, 6, 9, 0, 0);
const COMMANDS: readonly MenuCommand[] = [
  { name: 'status', usage: '/status', description: 'the agents at work and their meters' },
  { name: 'help', usage: '/help', description: 'the commands and the keys' },
  { name: 'tell', usage: '/tell [<who>] <words>', description: 'words for an agent at work' },
];
const DESCRIPTIONS = COMMANDS.map((command) => command.description);
const IDLE_HINT = '/ commands · Esc interrupts · Shift+Tab mode';
const MENU_HINT = '↑ ↓ choose · Enter runs · Tab completes · Esc closes';
const TODAY_HINT = 'status, help or tell [<actor>] <words>';
const USAGE_REPLY = 'tell needs words: /tell [<who>] <words>';

type MenuPlace = { screen: ScreenStandIn; typed: string[]; interrupted: string[]; channel: ViewChannel };

function menuPlace(withTable = true): MenuPlace {
  const screen = new ScreenStandIn();
  const typed: string[] = [];
  const interrupted: string[] = [];
  const view = terminalView({ lineOrigin, terminal: screen, promptLine: true, now: () => AT, redactor: new SecretRedactor(), ...(withTable ? { commands: COMMANDS } : {}) });
  const channel = new ViewChannel({ subject: 'ZZ-4', view });
  channel.control({
    interrupt: (who) => {
      interrupted.push(who);
      return `interrupting ${who}`;
    },
    switchMode: () => 'mode: auto',
  });
  channel.listen((line) => {
    typed.push(line);
    if (line === '/tell') channel.print(USAGE_REPLY);
  });
  return { screen, typed, interrupted, channel };
}

function noMenuSince(screen: ScreenStandIn, from: number): string[] {
  const shown = screen.text(from);
  return [...DESCRIPTIONS, MENU_HINT].filter((text) => shown.includes(text));
}

describe('command menu', () => {
  it('command menu: / opens a menu that lists the commands only', async () => {
    const { screen, channel } = menuPlace();
    await shows(screen, IDLE_HINT);
    const from = screen.mark();

    screen.type('/');

    for (const command of COMMANDS) await shows(screen, `${command.usage}`, from);
    for (const description of DESCRIPTIONS) await shows(screen, description, from);
    channel.close();
  });

  it('command menu: @s opens no menu', async () => {
    const { screen, channel } = menuPlace();
    await shows(screen, IDLE_HINT);
    const from = screen.mark();

    screen.type('@s');
    await settled();

    expect(noMenuSince(screen, from)).toEqual([]);
    channel.close();
  });

  it('command menu: #t opens no menu', async () => {
    const { screen, channel } = menuPlace();
    await shows(screen, IDLE_HINT);
    const from = screen.mark();

    screen.type('#t');
    await settled();

    expect(noMenuSince(screen, from)).toEqual([]);
    channel.close();
  });

  it('command menu: /s or @s on the second line opens no menu', async () => {
    const { screen, channel } = menuPlace();
    await shows(screen, IDLE_HINT);
    screen.type('/tell analyst');
    await settled();
    screen.type(SHIFT_ENTER);
    const from = screen.mark();

    screen.type('/s');
    screen.type(TAB);
    screen.type(' @s');
    await settled();

    expect(noMenuSince(screen, from)).toEqual([]);
    channel.close();
  });

  it('command menu: /s in the middle of a line opens no menu', async () => {
    const { screen, channel } = menuPlace();
    await shows(screen, IDLE_HINT);
    const from = screen.mark();

    screen.type('see /s');
    screen.type(TAB);
    await settled();

    expect(noMenuSince(screen, from)).toEqual([]);
    channel.close();
  });

  it('command menu: Tab completes /st to /status and sends nothing', async () => {
    const { screen, typed, channel } = menuPlace();
    screen.type('/st');
    await shows(screen, DESCRIPTIONS[0] ?? '');

    screen.type(TAB);
    await settled();

    expect(typed).toEqual([]);
    screen.type('now');
    screen.type(ENTER);
    expect(typed).toEqual(['/status now']);
    channel.close();
  });

  it('command menu: Tab on a plain line opens no menu', async () => {
    const { screen, channel } = menuPlace();
    await shows(screen, IDLE_HINT);
    const from = screen.mark();

    screen.type('sta');
    screen.type(TAB);
    await settled();

    expect(noMenuSince(screen, from)).toEqual([]);
    channel.close();
  });

  it('command menu: Esc closes the menu while an agent works, and opens no interrupt list', async () => {
    const { screen, interrupted, channel } = menuPlace();
    showProgress(channel)(progressLine({ at: AT, specId: 'ZZ-4', actor: 'analyst', step: 'work', what: 'started: session s-1' }), 'ZZ-4');
    screen.type('/');
    await shows(screen, MENU_HINT);
    const from = screen.mark();

    screen.type(ESCAPE);
    await settled();

    expect({ interrupted, list: screen.text(from).includes('Interrupt which') }).toEqual({ interrupted: [], list: false });
    screen.type(ESCAPE);
    expect(interrupted).toEqual(['analyst']);
    channel.close();
  });

  it('command menu: Enter on the /status item runs it', async () => {
    const { screen, typed, channel } = menuPlace();
    screen.type('/');
    await shows(screen, DESCRIPTIONS[0] ?? '');

    screen.type(ENTER);

    expect(typed).toEqual(['/status']);
    channel.close();
  });

  it('command menu: Enter on the /tell item sends a bare /tell, and the usage reply shows', async () => {
    const { screen, typed, channel } = menuPlace();
    screen.type('/te');
    await shows(screen, DESCRIPTIONS[2] ?? '');

    screen.type(ENTER);

    expect(typed).toEqual(['/tell']);
    await shows(screen, USAGE_REPLY);
    channel.close();
  });

  it('command menu: the hint line shows the menu keys while the menu is open', async () => {
    const { screen, channel } = menuPlace();
    await shows(screen, IDLE_HINT);
    const from = screen.mark();

    screen.type('/');

    await shows(screen, MENU_HINT, from);
    channel.close();
  });

  it('command menu: the hint line shows the idle text after Esc closes the menu', async () => {
    const { screen, channel } = menuPlace();
    screen.type('/');
    await shows(screen, MENU_HINT);
    const from = screen.mark();

    screen.type(ESCAPE);

    await shows(screen, IDLE_HINT, from);
    channel.close();
  });

  it("command menu: a view with no command table shows today's hint and no menu", async () => {
    const { screen, channel } = menuPlace(false);
    await shows(screen, TODAY_HINT);
    const from = screen.mark();

    screen.type('/');
    await settled();

    expect(noMenuSince(screen, from)).toEqual([]);
    channel.close();
  });

  it('command menu: the view of attach, built straight from the factory, shows the same menu and sends the picked command', async () => {
    const screen = new ScreenStandIn();
    const sent: string[] = [];
    const view = terminalView({ lineOrigin, terminal: screen, promptLine: true, now: () => AT, redactor: new SecretRedactor(), commands: COMMANDS })({ answer: () => {}, idleLine: (line) => sent.push(line) });
    screen.type('/');
    for (const description of DESCRIPTIONS) await shows(screen, description);

    screen.type(ENTER);

    expect(sent).toEqual(['/status']);
    view.close();
  });
});
