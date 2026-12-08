import type { EditorTheme, MarkdownTheme, SelectListTheme } from '@earendil-works/pi-tui';

const CSI = '\u001b[';

type Style = (text: string) => string;

function sgr(on: number, off: number): Style {
  return (text) => `${CSI}${on}m${text}${CSI}${off}m`;
}

const plain: Style = (text) => text;

export const bold = sgr(1, 22);
export const dim = sgr(2, 22);
export const red = sgr(31, 39);
const italic = sgr(3, 23);
const underline = sgr(4, 24);
const strikethrough = sgr(9, 29);
const cyan = sgr(36, 39);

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

export const LIST_THEME: SelectListTheme = { selectedPrefix: plain, selectedText: bold, description: dim, scrollInfo: dim, noMatch: dim };

export const EDITOR_THEME: EditorTheme = { borderColor: dim, selectList: LIST_THEME };
