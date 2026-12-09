export type SubjectForm = {
  holds(text: unknown): text is string;
  refusal(text: unknown): string;
};
