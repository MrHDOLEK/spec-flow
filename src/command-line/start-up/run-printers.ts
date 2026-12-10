export type LoggedPrinter = { logged(stage: string, line: string): void };

export class RunPrinters {
  readonly #printers = new Map<string, LoggedPrinter>();

  kept<Printer extends LoggedPrinter>(specId: string, printer: Printer): Printer {
    this.#printers.set(specId, printer);
    return printer;
  }

  logged(specId: string, stage: string, line: string): void {
    this.#printers.get(specId)?.logged(stage, line);
  }

  loggedInEach(stage: string, line: string): void {
    for (const printer of this.#printers.values()) printer.logged(stage, line);
  }
}
