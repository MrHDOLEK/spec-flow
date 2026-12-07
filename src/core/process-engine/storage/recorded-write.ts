export type LineRecorder = (line: string) => Promise<void>;

export type RecordedWrite = <T>(note: string, write: (recorder: LineRecorder) => Promise<T>) => Promise<T>;
