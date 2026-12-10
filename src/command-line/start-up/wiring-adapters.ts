export async function wiringAdapters() {
  const { claudeAccounts, launchAccounts } = await import('#adapters/agent-accounts');
  const { browserProfileFolder, browserProfilesRoot, browserServer, browserStarts, listsEvaluate } = await import('#adapters/agent-browser');
  const { startCommitRules, systemCallFacts } = await import('#adapters/call-target-facts');
  const {
    ActorProcesses,
    actorEnvironment,
    actorServerContext,
    claudeHomeFacts,
    claudeHomeOf,
    CodingAgentCheck,
    CodingAgentRunner,
    compactedLine,
    endedLine,
    installedCliPath,
    LaunchLog,
    launchLimit,
    meterLine,
    repositorySettingsFacts,
    RunActivity,
    sdkToolServer,
    skillsFolderOf,
    StallTimer,
    stalledSuspension,
    transcriptEvents,
  } = await import('#adapters/coding-agent');
  const { accountWindows, contextWindowsPath, FileModelWindows } = await import('#adapters/context-windows-file');
  const { DatabaseExecutionStores, preparedStateFolder } = await import('#adapters/execution-store-database');
  const { ActorSshAgents } = await import('#adapters/key-agent');
  const { mastraTurnRunner, ModelRunnerCheck, providerKeyNames } = await import('#adapters/model-agent');
  const { obsidianVaultFolder } = await import('#adapters/notes-vault-plugin');
  const { ProgressPrinter, ProgressRows, progressLogPath, rowText, showProgress } = await import('#adapters/progress-log-file');
  const { actorSystemPrompt } = await import('#adapters/prompt-files');
  const { RunTmpFolders, systemTmpRoot } = await import('#adapters/scratch-folders');
  const { lazySecretSource, secretNames, vaultKeyReader } = await import('#adapters/secret-store');
  const { ACTOR_NAMES, agentProfile, loadConfiguration, notesFolderOf, userFile } = await import('#adapters/settings-files');
  const { DiskRepositoryFiles } = await import('#adapters/spec-files');
  const { terminalHosts } = await import('#adapters/terminal-panels');
  const { gitRead, launchGitFacts, stepGitFacts } = await import('#adapters/version-history');
  const { terminalLineChannel, ViewChannel } = await import('#bridges/terminal-view');
  const { genericChildSpan } = await import('#bridges/trace-export');
  return {
    agentAccounts: { claudeAccounts, launchAccounts },
    agentBrowser: { browserProfileFolder, browserProfilesRoot, browserServer, browserStarts, listsEvaluate },
    callTargetFacts: { startCommitRules, systemCallFacts },
    codingAgent: {
      ActorProcesses,
      actorEnvironment,
      actorServerContext,
      claudeHomeFacts,
      claudeHomeOf,
      CodingAgentCheck,
      CodingAgentRunner,
      compactedLine,
      endedLine,
      installedCliPath,
      LaunchLog,
      launchLimit,
      meterLine,
      repositorySettingsFacts,
      RunActivity,
      sdkToolServer,
      skillsFolderOf,
      StallTimer,
      stalledSuspension,
      transcriptEvents,
    },
    contextWindowsFile: { accountWindows, contextWindowsPath, FileModelWindows },
    executionStoreDatabase: { DatabaseExecutionStores, preparedStateFolder },
    keyAgent: { ActorSshAgents },
    modelAgent: { mastraTurnRunner, ModelRunnerCheck, providerKeyNames },
    notesVaultPlugin: { obsidianVaultFolder },
    progressLogFile: { ProgressPrinter, ProgressRows, progressLogPath, rowText, showProgress },
    promptFiles: { actorSystemPrompt },
    scratchFolders: { RunTmpFolders, systemTmpRoot },
    secretStore: { lazySecretSource, secretNames, vaultKeyReader },
    settingsFiles: { ACTOR_NAMES, agentProfile, loadConfiguration, notesFolderOf, userFile },
    specFiles: { DiskRepositoryFiles },
    terminalPanels: { terminalHosts },
    versionHistory: { gitRead, launchGitFacts, stepGitFacts },
    terminalView: { terminalLineChannel, ViewChannel },
    traceExport: { genericChildSpan },
  };
}

export type WiringAdapters = Awaited<ReturnType<typeof wiringAdapters>>;
