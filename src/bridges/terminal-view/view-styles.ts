import type { EditorTheme, MarkdownTheme, SelectListTheme } from '@earendil-works/pi-tui';
import type { Redactor } from '#lib/secret-redaction';

const CSI = '\u001b[';

export type Style = (text: string) => string;

function sgr(on: number, off: number): Style {
  return (text) => `${CSI}${on}m${text}${CSI}${off}m`;
}

function layered(outer: Style, inner: Style): Style {
  return (text) => outer(inner(text));
}

const plain: Style = (text) => text;

export const bold = sgr(1, 22);
export const dim = sgr(2, 22);
export const red = sgr(31, 39);
const italic = sgr(3, 23);
const underline = sgr(4, 24);
const strikethrough = sgr(9, 29);
const cyan = sgr(36, 39);
const green = sgr(32, 39);
const yellow = sgr(33, 39);
const magenta = sgr(35, 39);
const brightBlue = sgr(94, 39);
const reverse = sgr(7, 27);

export type ViewPaint = {
  readonly agent: Style;
  readonly reply: Style;
  readonly waiting: Style;
  readonly asking: Style;
  readonly done: Style;
  readonly failed: Style;
  readonly meta: Style;
};

const COLOUR_PAINT: ViewPaint = {
  agent: brightBlue,
  reply: magenta,
  waiting: layered(yellow, layered(bold, reverse)),
  asking: layered(yellow, bold),
  done: green,
  failed: red,
  meta: dim,
};

const NO_COLOUR_PAINT: ViewPaint = { agent: bold, reply: bold, waiting: reverse, asking: bold, done: plain, failed: plain, meta: dim };

export const PLAIN_PAINT: ViewPaint = { agent: plain, reply: plain, waiting: plain, asking: plain, done: plain, failed: plain, meta: plain };

export function viewPaint(noColor: boolean): ViewPaint {
  return noColor ? NO_COLOUR_PAINT : COLOUR_PAINT;
}

export function redactedPaint(paint: ViewPaint, redactor: Redactor): ViewPaint {
  const shown =
    (style: Style): Style =>
    (text) =>
      style(redactor.redact(text));
  return {
    agent: shown(paint.agent),
    reply: shown(paint.reply),
    waiting: shown(paint.waiting),
    asking: shown(paint.asking),
    done: shown(paint.done),
    failed: shown(paint.failed),
    meta: shown(paint.meta),
  };
}

export const MARKDOWN_THEME: MarkdownTheme = {
  heading: bold,
  link: underline,
  linkUrl: dim,
  code: cyan,
  codeBlock: plain,
  codeBlockBorder: dim,
  quote: italic,
  quoteBorder: dim,
  hr: dim,
  listBullet: plain,
  bold,
  italic,
  strikethrough,
  underline,
};

const NO_COLOUR_MARKDOWN_THEME: MarkdownTheme = { ...MARKDOWN_THEME, code: plain };

export function markdownTheme(noColor: boolean): MarkdownTheme {
  return noColor ? NO_COLOUR_MARKDOWN_THEME : MARKDOWN_THEME;
}

export const LIST_THEME: SelectListTheme = { selectedPrefix: plain, selectedText: bold, description: dim, scrollInfo: dim, noMatch: dim };

export const EDITOR_THEME: EditorTheme = { borderColor: dim, selectList: LIST_THEME };
