export type StepShown = { readonly specId: string; readonly actor: string; readonly step: string };

export type AgentShown = StepShown & { readonly slice?: string; readonly label: string };

export type ShownSession = { readonly owner: string; readonly role: string; readonly noteActor: string; readonly sessionId: string };
