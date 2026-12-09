export type Description = {
  readonly title: string;
  readonly lines: readonly string[];
  readonly parts: readonly Description[];
};

export interface Describable {
  describe(): Description;
}
