import type { OptionsCodec } from '../values/index.ts';

export interface PartFactory<Part> {
  readonly key: string;
  readonly options: OptionsCodec;
  make(options: unknown): Part;
}
