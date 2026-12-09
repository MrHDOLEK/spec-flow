export async function wiringAdapters() {
  const { claudeAccounts, launchAccounts } = await import('../../adapters/agent-accounts/index.ts');
  const { browserProfileFolder, browserProfilesRoot, browserServer, listsEvaluate } = await import('../../adapters/agent-browser/index.ts');
  const { startCommitRules, systemCallFacts } = await import('../../adapters/call-target-facts/index.ts');
  const {
    ActorProcesses,
    actorEnvironment,
    actorServerContext,
    claudeHomeFacts,
    claudeHomeOf,
    CodingAgentRunner,
    compactedLine,
    installedCliPath,
    LaunchLog,
    launchLimit,
    repositorySettingsFacts,
    RunActivity,
    skillsFolderOf,
    StallTimer,
    stalledSuspension,
    transcriptEvents,
  } = await import('../../adapters/coding-agent/index.ts');
  const { accountWindows, contextWindowsPath, FileModelWindows } = await import('../../adapters/context-windows-file/index.ts');
  const { DatabaseExecutionStores, preparedStateFolder } = await import('../../adapters/execution-store-database/index.ts');
  const { ActorSshAgents } = await import('../../adapters/key-agent/index.ts');
  const { mastraTurnRunner } = await import('../../adapters/model-agent/index.ts');
  const { obsidianVaultFolder } = await import('../../adapters/notes-vault-plugin/index.ts');
  const { ProgressPrinter, ProgressRows, progressLogPath, rowText, showProgress } = await import('../../adapters/progress-log-file/index.ts');
  const { actorSystemPrompt } = await import('../../adapters/prompt-files/index.ts');
  const { RunTmpFolders, systemTmpRoot } = await import('../../adapters/scratch-folders/index.ts');
  const { lazySecretSource, secretNames, vaultKeyReader } = await import('../../adapters/secret-store/index.ts');
  const { ACTOR_NAMES, agentProfile, loadConfiguration, notesFolderOf } = await import('../../adapters/settings-files/index.ts');
  const { DiskRepositoryFiles } = await import('../../adapters/spec-files/index.ts');
  const { terminalHosts } = await import('../../adapters/terminal-panels/index.ts');
  const { gitRead, launchGitFacts, stepGitFacts } = await import('../../adapters/version-history/index.ts');
  const { terminalLineChannel, ViewChannel } = await import('../../bridges/terminal-view/index.ts');
  const { genericChildSpan } = await import('../../bridges/trace-export/index.ts');
  return {
    agentAccounts: { claudeAccounts, launchAccounts },
    agentBrowser: { browserProfileFolder, browserProfilesRoot, browserServer, listsEvaluate },
    callTargetFacts: { startCommitRules, systemCallFacts },
    codingAgent: {
      ActorProcesses,
      actorEnvironment,
      actorServerContext,
      claudeHomeFacts,
      claudeHomeOf,
      CodingAgentRunner,
      compactedLine,
      installedCliPath,
      LaunchLog,
      launchLimit,
      repositorySettingsFacts,
      RunActivity,
      skillsFolderOf,
      StallTimer,
      stalledSuspension,
      transcriptEvents,
    },
    contextWindowsFile: { accountWindows, contextWindowsPath, FileModelWindows },
    executionStoreDatabase: { DatabaseExecutionStores, preparedStateFolder },
    keyAgent: { ActorSshAgents },
    modelAgent: { mastraTurnRunner },
    notesVaultPlugin: { obsidianVaultFolder },
    progressLogFile: { ProgressPrinter, ProgressRows, progressLogPath, rowText, showProgress },
    promptFiles: { actorSystemPrompt },
    scratchFolders: { RunTmpFolders, systemTmpRoot },
    secretStore: { lazySecretSource, secretNames, vaultKeyReader },
    settingsFiles: { ACTOR_NAMES, agentProfile, loadConfiguration, notesFolderOf },
    specFiles: { DiskRepositoryFiles },
    terminalPanels: { terminalHosts },
    versionHistory: { gitRead, launchGitFacts, stepGitFacts },
    terminalView: { terminalLineChannel, ViewChannel },
    traceExport: { genericChildSpan },
  };
}

export type WiringAdapters = Awaited<ReturnType<typeof wiringAdapters>>;
