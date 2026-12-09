export type CommitSettings = { check: string; body: boolean; trailers: boolean; noVerify: boolean };

export type CommitRules = CommitSettings & { script: string | undefined };
