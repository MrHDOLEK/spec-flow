export type EngineResult =
  | { status: 'success' }
  | { status: 'continue' }
  | { status: 'suspended'; stop: string; detail: string; message?: string }
  | { status: 'failed'; reason: string }
  | { status: 'refused'; message: string };
