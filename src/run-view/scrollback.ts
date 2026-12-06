import { Container, type TuiMainScreenRenderState } from '@earendil-works/pi-tui';

export const SCROLLBACK_ENTRIES = 2000;
export const KEPT_ENTRIES = 1000;

export class Scrollback extends Container {
  get size(): number {
    return this.children.length;
  }

  full(): boolean {
    return this.children.length > SCROLLBACK_ENTRIES;
  }

  dropAbove(state: TuiMainScreenRenderState, width: number): TuiMainScreenRenderState | undefined {
    if (state.previousWidth !== width || state.previousLines.length === 0) return undefined;
    let lines = 0;
    let count = 0;
    while (count < this.children.length - KEPT_ENTRIES) {
      const next = this.children[count]?.render(width).length ?? 0;
      if (lines + next > state.previousViewportTop) break;
      lines += next;
      count += 1;
    }
    if (count === 0) return undefined;
    this.children.splice(0, count);
    return {
      ...state,
      previousLines: state.previousLines.slice(lines),
      cursorRow: state.cursorRow - lines,
      hardwareCursorRow: state.hardwareCursorRow - lines,
      maxLinesRendered: state.maxLinesRendered - lines,
      previousViewportTop: state.previousViewportTop - lines,
    };
  }
}
