export type ResumableTurn = { readonly prompt: string; readonly resumeSession?: string };

export function resumedTurn<T extends ResumableTurn>(turn: T, sessionId: string, prompt: string): T {
  if (sessionId === '') return { ...turn, prompt: `${turn.prompt}\n\n${prompt}` };
  return { ...turn, resumeSession: sessionId, prompt };
}
