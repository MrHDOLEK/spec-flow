import { Text, type TuiMainScreenRenderState } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import { trimmed } from './rendered-lines.fixture.ts';
import { KEPT_ENTRIES, SCROLLBACK_ENTRIES, Scrollback } from './scrollback.ts';

describe('scrollback', () => {
  it('view: the scrollback drops only entries above the screen, and the render state follows', () => {
    const scrollback = new Scrollback();
    const total = SCROLLBACK_ENTRIES + 1;
    for (let count = 0; count < total; count += 1) scrollback.addChild(new Text(`entry ${count}`, 0, 0));
    expect(scrollback.full()).toBe(true);
    const width = 40;
    const state: TuiMainScreenRenderState = {
      previousLines: [...scrollback.render(width), 'live'],
      previousWidth: width,
      previousHeight: 30,
      cursorRow: total,
      hardwareCursorRow: total,
      maxLinesRendered: total + 1,
      previousViewportTop: total + 1 - 30,
    };
    expect(scrollback.dropAbove(state, width + 1)).toBeUndefined();
    const dropped = scrollback.dropAbove(state, width);
    const gone = total - KEPT_ENTRIES;
    expect(scrollback.size).toBe(KEPT_ENTRIES);
    expect(dropped).toMatchObject({ cursorRow: total - gone, hardwareCursorRow: total - gone, previousViewportTop: total + 1 - 30 - gone });
    expect(dropped?.previousLines).toHaveLength(KEPT_ENTRIES + 1);
    expect(trimmed(dropped?.previousLines.slice(0, 1) ?? [])).toEqual([`entry ${gone}`]);
    expect(new Scrollback().dropAbove(state, width)).toBeUndefined();
  });
});
