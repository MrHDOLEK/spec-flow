export type LivenessRow = { subject: string; agentKey: string; step: string; lastActivity?: Date; stallSecondsLeft?: number };

export type LivenessSource = () => LivenessRow[];
