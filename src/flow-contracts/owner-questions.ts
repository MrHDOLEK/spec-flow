export type QuestionOption = { key: string; label: string; description?: string };

export type ChosenAnswer = { id: string; key: string; words: string };

export type AskedQuestion = { id: string; options: QuestionOption[]; recommended: string; kind?: string };

export type AskOwnerResult =
  | { kind: 'answered'; answers: ChosenAnswer[] }
  | { kind: 'away'; ids: string[]; reply: string }
  | { kind: 'refused'; reply: string };

export type ShownQuestion = { id: string; text: string; options: QuestionOption[]; recommended: string };

export type ShownPermission = { tool: string; inputText: string; inputHash: string; title: string };

export type PermissionAnswer = 'allow' | 'deny';
