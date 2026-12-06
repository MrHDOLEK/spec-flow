export type ShellList = { segments: Segment[] };

export type Word = { text: string; raw: string; substitutions: ShellList[]; expands?: boolean };

export type Redirect = { op: string; target: Word | undefined };

export type Heredoc = { text: string; expands: boolean; substitutions: ShellList[] };

export type Segment = { words: Word[]; redirects: Redirect[]; heredocs: Heredoc[] };

type PendingHeredoc = { segment: Segment; delimiter: string; stripTabs: boolean; quoted: boolean };

const SEPARATORS = ['&&', '||', ';;', '|&', ';', '|', '&', '(', ')'];
const REDIRECT = /^(\d*|&)(>>|>&|>\||<<<|<<-|<<|<&|<>|>|<)/;
const BLANK = /[ \t]/;
const QUOTING = /['"\\]/;
const EXPANSION_START = /[A-Za-z_{0-9@*#?$!-]/;
const ANSI_C_ESCAPES: Readonly<Record<string, string>> = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };
const ANSI_C_NUMBER: ReadonlyArray<{ lead: string; pattern: RegExp; base: number }> = [
  { lead: 'x', pattern: /^[0-9A-Fa-f]{1,2}/, base: 16 },
  { lead: 'u', pattern: /^[0-9A-Fa-f]{1,4}/, base: 16 },
  { lead: 'U', pattern: /^[0-9A-Fa-f]{1,8}/, base: 16 },
];
const OCTAL_DIGITS = /^[0-7]{1,3}/;
const MAX_CODE_POINT = 0x10ffff;

class ShellSyntax extends Error {}

function emptySegment(): Segment {
  return { words: [], redirects: [], heredocs: [] };
}

class ShellReader {
  readonly #text: string;
  #at = 0;
  readonly #pending: PendingHeredoc[] = [];

  constructor(text: string) {
    this.#text = text;
  }

  get done(): boolean {
    return this.#at >= this.#text.length;
  }

  list(closer?: string): ShellList {
    const segments: Segment[] = [];
    let segment = emptySegment();
    let word: Word | undefined;
    let redirect: Redirect | undefined;
    const endWord = () => {
      if (!word) return;
      if (redirect) {
        redirect.target = word;
        if (redirect.op === '<<' || redirect.op === '<<-') {
          this.#pending.push({ segment, delimiter: word.text, stripTabs: redirect.op === '<<-', quoted: QUOTING.test(word.raw) });
        }
        redirect = undefined;
      } else segment.words.push(word);
      word = undefined;
    };
    const endSegment = () => {
      endWord();
      if (redirect) throw new ShellSyntax('a redirection without a target');
      if (segment.words.length > 0 || segment.redirects.length > 0) segments.push(segment);
      segment = emptySegment();
    };
    const into = (): Word => {
      word ??= { text: '', raw: '', substitutions: [] };
      return word;
    };
    while (!this.done) {
      const char = this.#text[this.#at] ?? '';
      if (closer !== undefined && char === closer && !word) {
        this.#at += 1;
        endSegment();
        return { segments };
      }
      if (char === '\n') {
        this.#at += 1;
        endSegment();
        this.#readHeredocs();
        continue;
      }
      if (BLANK.test(char)) {
        this.#at += 1;
        endWord();
        continue;
      }
      if (char === '#' && !word) {
        while (!this.done && this.#text[this.#at] !== '\n') this.#at += 1;
        continue;
      }
      if ((char === '<' || char === '>') && this.#text[this.#at + 1] === '(' && !word) {
        this.#at += 2;
        const start = this.#at;
        const inner = this.list(')');
        into().substitutions.push(inner);
        word = { ...into(), raw: `${char}(${this.#text.slice(start, this.#at)}`, text: `${char}(…)` };
        continue;
      }
      const redirectOp = this.#redirectAt(word);
      if (redirectOp !== undefined) {
        endWord();
        if (redirect) throw new ShellSyntax('two redirections in a row');
        this.#at += redirectOp.length;
        redirect = { op: redirectOp.replace(/^\d+|^&/, ''), target: undefined };
        segment.redirects.push(redirect);
        const attached = /^(>&|<&)(\d|-)/.exec(this.#text.slice(this.#at - 2));
        if (attached && (redirect.op === '>&' || redirect.op === '<&')) {
          redirect.target = { text: `&${attached[2]}`, raw: `&${attached[2]}`, substitutions: [] };
          this.#at += 1;
          redirect = undefined;
        }
        continue;
      }
      const separator = word ? undefined : SEPARATORS.find((op) => this.#text.startsWith(op, this.#at));
      const midWordSeparator = word && [';', '|', '&', ')', '('].includes(char) ? char : undefined;
      if (separator !== undefined || midWordSeparator !== undefined) {
        if (closer === ')' && char === ')') {
          this.#at += 1;
          endSegment();
          return { segments };
        }
        const op = separator ?? SEPARATORS.find((candidate) => this.#text.startsWith(candidate, this.#at)) ?? char;
        this.#at += op.length;
        endSegment();
        continue;
      }
      this.#wordPart(into());
    }
    if (closer !== undefined) throw new ShellSyntax(`no closing ${closer}`);
    endSegment();
    if (this.#pending.length > 0) throw new ShellSyntax('a here-document without its end');
    return { segments };
  }

  #redirectAt(word: Word | undefined): string | undefined {
    const rest = this.#text.slice(this.#at);
    const match = REDIRECT.exec(rest);
    if (!match) return undefined;
    const [whole, prefix] = match;
    if (prefix !== undefined && prefix !== '' && word) return undefined;
    if (prefix === '&' && rest.startsWith('&&')) return undefined;
    if (/^\d+$/.test(prefix ?? '') && word) return undefined;
    return whole;
  }

  #wordPart(word: Word): void {
    const char = this.#text[this.#at] ?? '';
    if (char === "'") {
      const end = this.#text.indexOf("'", this.#at + 1);
      if (end < 0) throw new ShellSyntax('an open single quote');
      word.text += this.#text.slice(this.#at + 1, end);
      word.raw += this.#text.slice(this.#at, end + 1);
      this.#at = end + 1;
      return;
    }
    if (char === '"') {
      this.#doubleQuoted(word);
      return;
    }
    if (char === '$' && this.#text[this.#at + 1] === "'") {
      this.#ansiQuoted(word);
      return;
    }
    if (char === '$' && this.#text[this.#at + 1] === '"') {
      word.raw += '$';
      this.#at += 1;
      this.#doubleQuoted(word);
      return;
    }
    if (char === '\\') {
      const next = this.#text[this.#at + 1];
      if (next === undefined) throw new ShellSyntax('a backslash at the end');
      if (next !== '\n') word.text += next;
      word.raw += this.#text.slice(this.#at, this.#at + 2);
      this.#at += 2;
      return;
    }
    if (char === '$' && this.#text[this.#at + 1] === '(') {
      this.#substitution(word);
      return;
    }
    if (char === '`') {
      this.#backtick(word);
      return;
    }
    if (char === '$' && EXPANSION_START.test(this.#text[this.#at + 1] ?? '')) word.expands = true;
    word.text += char;
    word.raw += char;
    this.#at += 1;
  }

  #ansiQuoted(word: Word): void {
    const start = this.#at;
    this.#at += 2;
    while (!this.done) {
      const char = this.#text[this.#at] ?? '';
      if (char === "'") {
        this.#at += 1;
        word.raw += this.#text.slice(start, this.#at);
        return;
      }
      if (char !== '\\') {
        word.text += char;
        this.#at += 1;
        continue;
      }
      word.text += this.#ansiEscape();
    }
    throw new ShellSyntax('an open ANSI-C quote');
  }

  #ansiEscape(): string {
    const lead = this.#text[this.#at + 1] ?? '';
    const rest = this.#text.slice(this.#at + 2);
    const simple = ANSI_C_ESCAPES[lead];
    if (simple !== undefined) {
      this.#at += 2;
      return simple;
    }
    const number = ANSI_C_NUMBER.find((form) => form.lead === lead);
    const digits = number?.pattern.exec(rest)?.[0];
    if (number !== undefined && digits !== undefined) {
      this.#at += 2 + digits.length;
      const point = Number.parseInt(digits, number.base);
      if (point > MAX_CODE_POINT) throw new ShellSyntax('an ANSI-C escape past the last code point');
      return String.fromCodePoint(point);
    }
    const octal = OCTAL_DIGITS.exec(this.#text.slice(this.#at + 1))?.[0];
    if (octal !== undefined) {
      this.#at += 1 + octal.length;
      return String.fromCodePoint(Number.parseInt(octal, 8) & 0xff);
    }
    if (lead === 'c' && rest.length > 0) {
      this.#at += 3;
      return String.fromCharCode((rest.codePointAt(0) ?? 0) & 0x1f);
    }
    this.#at += 2;
    return `\\${lead}`;
  }

  #doubleQuoted(word: Word): void {
    const start = this.#at;
    this.#at += 1;
    while (!this.done) {
      const char = this.#text[this.#at] ?? '';
      if (char === '"') {
        this.#at += 1;
        word.raw += this.#text.slice(start, this.#at);
        return;
      }
      if (char === '\\') {
        const next = this.#text[this.#at + 1] ?? '';
        word.text += ['"', '\\', '$', '`', '\n'].includes(next) ? (next === '\n' ? '' : next) : `\\${next}`;
        this.#at += 2;
        continue;
      }
      if (char === '$' && this.#text[this.#at + 1] === '(') {
        const inner: Word = { text: '', raw: '', substitutions: [] };
        this.#substitution(inner);
        word.text += inner.text;
        word.substitutions.push(...inner.substitutions);
        continue;
      }
      if (char === '`') {
        const inner: Word = { text: '', raw: '', substitutions: [] };
        this.#backtick(inner);
        word.text += inner.text;
        word.substitutions.push(...inner.substitutions);
        continue;
      }
      if (char === '$' && EXPANSION_START.test(this.#text[this.#at + 1] ?? '')) word.expands = true;
      word.text += char;
      this.#at += 1;
    }
    throw new ShellSyntax('an open double quote');
  }

  #substitution(word: Word): void {
    const start = this.#at;
    if (this.#text.startsWith('$((', this.#at)) {
      const end = this.#text.indexOf('))', this.#at);
      if (end < 0) throw new ShellSyntax('an open arithmetic expansion');
      word.text += this.#text.slice(this.#at, end + 2);
      word.raw += this.#text.slice(this.#at, end + 2);
      this.#at = end + 2;
      return;
    }
    this.#at += 2;
    const inner = new ShellReader(this.#text);
    inner.#at = this.#at;
    const list = inner.list(')');
    this.#at = inner.#at;
    word.substitutions.push(list);
    word.text += '$(…)';
    word.raw += this.#text.slice(start, this.#at);
  }

  #backtick(word: Word): void {
    let end = this.#at + 1;
    while (end < this.#text.length && this.#text[end] !== '`') end += this.#text[end] === '\\' ? 2 : 1;
    if (end >= this.#text.length) throw new ShellSyntax('an open backtick');
    word.substitutions.push(shellList(this.#text.slice(this.#at + 1, end).replace(/\\`/g, '`')));
    word.text += '$(…)';
    word.raw += this.#text.slice(this.#at, end + 1);
    this.#at = end + 1;
  }

  #readHeredocs(): void {
    while (this.#pending.length > 0) {
      const pending = this.#pending.shift();
      if (!pending) return;
      const lines: string[] = [];
      for (;;) {
        if (this.done) throw new ShellSyntax(`no end line ${pending.delimiter}`);
        const end = this.#text.indexOf('\n', this.#at);
        const line = this.#text.slice(this.#at, end < 0 ? undefined : end);
        this.#at = end < 0 ? this.#text.length : end + 1;
        const compared = pending.stripTabs ? line.replace(/^\t+/, '') : line;
        if (compared === pending.delimiter) break;
        lines.push(compared);
      }
      const text = lines.join('\n');
      pending.segment.heredocs.push(pending.quoted ? { text, expands: false, substitutions: [] } : bodyExpansions(text));
    }
  }

  expandedBody(): Heredoc {
    const body: Word = { text: '', raw: '', substitutions: [] };
    while (!this.done) {
      const char = this.#text[this.#at] ?? '';
      if (char === '\\') {
        this.#at += 2;
        continue;
      }
      if (char === '$' && this.#text[this.#at + 1] === '(') {
        this.#substitution(body);
        continue;
      }
      if (char === '`') {
        this.#backtick(body);
        continue;
      }
      if (char === '$' && EXPANSION_START.test(this.#text[this.#at + 1] ?? '')) body.expands = true;
      this.#at += 1;
    }
    return { text: this.#text, expands: body.expands === true || body.substitutions.length > 0, substitutions: body.substitutions };
  }
}

function bodyExpansions(text: string): Heredoc {
  return new ShellReader(text).expandedBody();
}

function shellList(text: string): ShellList {
  return new ShellReader(text).list();
}

export function readShell(command: string): ShellList | undefined {
  try {
    return shellList(command);
  } catch (error) {
    if (error instanceof ShellSyntax) return undefined;
    throw error;
  }
}
