const PLAIN_COMMANDS = new Set(['p', 'd', 'q', 'Q', 'n', 'N', 'P', 'D', '=', 'l', 'h', 'H', 'g', 'G', 'x', 'z', 'F']);
const LABEL_COMMANDS = new Set([':', 'b', 't', 'T']);
const ADDRESS_CHARS = /[0-9$,!~+\s;{}]/;
const SAFE_SUBSTITUTE_FLAGS = /^[gpiImM0-9]*$/;
const FLAG_LETTERS = /^-[nErsuzE]+$/;
const FLAGS_THEN_SCRIPT = /^-[nErsuzE]*e$/;

class SedScan {
  readonly #text: string;
  #at = 0;

  constructor(text: string) {
    this.#text = text;
  }

  #delimited(delimiter: string): boolean {
    while (this.#at < this.#text.length) {
      const char = this.#text[this.#at];
      if (char === '\\') {
        this.#at += 2;
        continue;
      }
      this.#at += 1;
      if (char === delimiter) return true;
    }
    return false;
  }

  #substitute(): boolean {
    const delimiter = this.#text[this.#at];
    if (delimiter === undefined || delimiter === '\n' || delimiter === '\\') return false;
    this.#at += 1;
    if (!this.#delimited(delimiter) || !this.#delimited(delimiter)) return false;
    const start = this.#at;
    while (this.#at < this.#text.length && !/[;\n}]/.test(this.#text[this.#at] ?? '')) this.#at += 1;
    return SAFE_SUBSTITUTE_FLAGS.test(this.#text.slice(start, this.#at).trim());
  }

  #label(): void {
    while (this.#at < this.#text.length && !/[;\n}]/.test(this.#text[this.#at] ?? '')) this.#at += 1;
  }

  safe(): boolean {
    while (this.#at < this.#text.length) {
      const char = this.#text[this.#at] ?? '';
      if (char === '#') {
        while (this.#at < this.#text.length && this.#text[this.#at] !== '\n') this.#at += 1;
        continue;
      }
      if (char === '/') {
        this.#at += 1;
        if (!this.#delimited('/')) return false;
        continue;
      }
      if (char === '\\') {
        const delimiter = this.#text[this.#at + 1] ?? '';
        this.#at += 2;
        if (!this.#delimited(delimiter)) return false;
        continue;
      }
      this.#at += 1;
      if (ADDRESS_CHARS.test(char) || char === '\n') continue;
      if (char === 's' || char === 'y') {
        if (!this.#substitute()) return false;
        continue;
      }
      if (LABEL_COMMANDS.has(char)) {
        this.#label();
        continue;
      }
      if (!PLAIN_COMMANDS.has(char)) return false;
    }
    return true;
  }
}

export function sedScriptSafe(script: string): boolean {
  return new SedScan(script).safe();
}

export function sedReadOnly(args: string[]): boolean {
  const scripts: string[] = [];
  const operands: string[] = [];
  let given = false;
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at] ?? '';
    if (arg === '-e' || arg === '--expression' || FLAGS_THEN_SCRIPT.test(arg)) {
      scripts.push(args[at + 1] ?? '');
      given = true;
      at += 1;
    } else if (arg.startsWith('--expression=')) {
      scripts.push(arg.slice('--expression='.length));
      given = true;
    } else if (arg === '-' || !arg.startsWith('-')) operands.push(arg);
    else if (!FLAG_LETTERS.test(arg) && !['--quiet', '--silent', '--regexp-extended', '--posix', '--debug', '--null-data', '--separate'].includes(arg)) return false;
  }
  if (!given) scripts.push(operands.shift() ?? '');
  return scripts.every(sedScriptSafe);
}
