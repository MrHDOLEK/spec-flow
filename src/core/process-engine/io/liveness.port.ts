export type LivenessRow = { specId: string; owner: string; step: string; lastActivity?: Date; stallSecondsLeft?: number };

export type LivenessSource = () => LivenessRow[];
