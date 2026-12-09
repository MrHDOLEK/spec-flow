export function subjectTraceMetadata(subjectKey: string, subjectId: string): Record<string, string> {
  return { [subjectKey]: subjectId };
}
