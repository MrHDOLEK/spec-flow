export type { Actor } from './actor-names.ts';
export { ACTORS, OWN_SCOPE_ROLES } from './actor-names.ts';
export type { SpecPlace, SpecTraits } from './place-and-traits.ts';
export { isSpecTraits } from './place-and-traits.ts';
export { AGENTS_ANSWER_UNTIL, AUTONOMY, LISTED_STOP, OWNER_ONLY_KINDS, REQUEST_KIND } from './answer-names.ts';
export type { BoardColumn } from './board-columns.ts';
export { FLOW_SERVER_NAME } from './flow-server-name.ts';
export { BROWSER_TOOL_PREFIX, BROWSER_URL_REFUSALS } from './browser-tool-words.ts';
export { SPEC_TRACE_KEY } from './spec-trace-key.ts';
export { CRITIC_RESTARTED, handOffHeading } from './hand-off-lines.ts';
export {
  answeredQuestionsPart,
  CLARIFY_SECTION,
  contextLimitLine,
  FEEDBACK_SECTION,
  FRESH_SESSION_OPENING,
  FRESH_SESSION_WITHOUT_HAND_OFF,
  HAND_OFF_FORM,
  HAND_OFF_TOOLS,
  handOffMissingLine,
  handOffName,
  handOffQuestion,
  handOffWrittenLine,
  latestWorkPart,
  WORK_SECTION,
} from './hand-off-texts.ts';
export { BOUNDARY_AS_ROOT, isModeSwitchLine, modeSwitchLine } from './permission-mode-texts.ts';
export { dockerOnRunner, HOST_AS_ROOT } from './sandbox-kind-texts.ts';
export type { ActionOutcome, RowResult } from './record-results.ts';
export type { BumpStatus, SpecFacts } from './spec-facts.ts';
export { PROCESS_NAME } from './process-name.ts';
export { OWNER_KEY_MARK, OWNER_TOLD, OWNER_TOLD_DELIVERED, TOLD_INTRO, toldHash, toldLine } from './told-lines.ts';
export type { PromptOwner, QueuedPrompt, QueueStop } from './queued-prompts.ts';
export { QUEUE_STOPS } from './queued-prompts.ts';
export {
  END_STATE_HOLD_MS,
  finishedSign,
  permissionWaitingSign,
  questionsWaitingSign,
  runDoneSign,
  runFailedSign,
  runSuspendedSign,
  wordsWaitingSign,
  workingSign,
} from './program-state-texts.ts';
export { OWNER_AWAY_AT_PERMISSION, OWNER_DENIED, OWNER_INTERRUPTED_CALL, permissionAnswerLine, permissionAskedLine } from './permission-answer-texts.ts';
export type { BoardLockSettings } from './board-lock.ts';
export { BOARD, boardLockPath } from './board-lock.ts';
export type { RepoPlace } from './repository-place.ts';
export { branchTagOf, isDefaultBranch, repoPlaceAt } from './repository-place.ts';
export type { ActorName, ActorSettings } from './spec-flow-settings.ts';
export type { ActorProfile } from './actor-profile.ts';
export { agentProfileOf } from './actor-profile.ts';
export { ACTOR_NAMES, SPEC_FLOW_SETTINGS, actorSettingsSchema } from './spec-flow-settings.ts';
export { LANGUAGES_HEADING, type LanguageSettings, languageLines } from './language-lines.ts';
export { CRITIC_STARTED, extensionLine, type LimitKind, limitPatterns, limitReason, LOOP_LIMITS, reopenedLine } from './loop-limits.ts';
export { actorAfter, isRunStep, nextActor, orderIndex, type RunStep } from './actor-order.ts';
export { stepMessage } from './step-message.ts';
export { ACTOR_MARKER_NAME, VAULT_KEY_NAME } from './actor-environment.ts';
export { FlowFailure } from './flow-failure.ts';
export { badSpecId, isSpecId, SPEC_ID_FORM, specIdSchema } from './spec-id-form.ts';
export { SESSION_SERVER_INSTRUCTIONS, SESSION_SERVER_NAME } from './session-server-name.ts';
export { pausedRows, withRowResults } from './gate-rows.ts';
export { LOG_LINE, datedLine, filledLines, finished, isActor, lineText, logLines, sectionBody, sectionLines } from './note-format.ts';
export { CONSTRAINTS_LINE, SUMMARY_PART_LINES } from './summary-parts.ts';
export type { Spec, WorktreeWord } from './spec-file-text.ts';
export { DEDICATED_LINE, INDEX_MARKER, SPEC_CARD, dedicatedBranchOf, fieldOf, fileText, frontmatterHas, linesOf, mapFrontmatter, withFlags } from './spec-file-text.ts';
export { DEFAULT_VAULT_NAME } from './vault-name.ts';
export type { CriticLevel } from './note-texts.ts';
export {
  AUTO_ANSWER_MARK,
  LEFT_AUTO_TEXT,
  LOG_MARKER,
  NOTE_ACTOR_LINE,
  autoAnswerLine,
  blankBodyRefusal,
  headingMarker,
  notePath,
  openedNoteText,
} from './note-texts.ts';
export {
  FINAL_REVIEW_HEADING,
  FINAL_REVIEW_MARKER,
  FINAL_REVIEW_SECTION,
  FINAL_REVIEW_STEP,
  FINAL_REVIEW_WAITS,
  LEFT_MARK,
  POSTMORTEM_ENTRY_HEADING,
  POSTMORTEM_MARKER,
  REFUSED_MARK,
  RUN_MODE,
  SESSION_MODE,
  SUMMARY_MARKER,
  WHERE_IT_STANDS,
  autoRefusal,
  cardPrefix,
  cardTags,
  noOpenAction,
  noPostmortemEntry,
  noSpecFile,
  postmortemPath,
  postmortemTitle,
  specTags,
  summaryPath,
} from './progress-texts.ts';
export type { CardOwner } from './board-texts.ts';
export {
  BACKLOG_MARKER,
  BOARD_CARD_LINE,
  BOARD_KEPT,
  DONE_MARKER,
  EMPTY_BOARD,
  boardCounts,
  boardKept,
  boardScaffolded,
  boardUnread,
  boardUnwritten,
  ownerCard,
  placeCard,
  specFileCard,
  squeeze,
  versionOrder,
} from './board-texts.ts';
export type { HookAnswers, HookQuestion, PythonManager, ToolingFacts } from './project-hook-texts.ts';
export {
  COMMIT_HOOK_FILES,
  DECISIONS_FOLDER,
  GUARDRAIL_FILES,
  HOOK_ROUND_ID,
  HOOK_ROUND_OPTIONS,
  PLANS_FOLDER,
  PYTHON_TOOLS,
  WORKFLOWS_FOLDER,
  filledHookText,
  hookAsksText,
  hookFilledLine,
  hookLeftText,
  hookLineChoice,
  hookLineText,
  hookPath,
  hookPlaceholders,
  hookQuestions,
  hookRoundText,
  hookRunRefusal,
  hookStoppedText,
  hookWordsUnusedText,
  hookWrittenLine,
  placeholderNoticeText,
  projectHookText,
} from './project-hook-texts.ts';
export { KNOWLEDGE_PAGES, SPEC_FLOW_KNOWLEDGE_TEXTS } from './knowledge-texts.ts';
export type { ActorCalledStop, NamedStop, Suspension } from './named-stops.ts';
export {
  ACTOR_CALLED_STOPS,
  isActorCalledStop,
  LISTED_PUSH_REPLY,
  listedPushLine,
  NAMED_STOPS,
  ownStopReply,
  STOP_NEEDS_ONE_LINE,
  stopOfSuspendLine,
  stoppedReply,
  suspendLine,
  unknownStopReply,
} from './named-stops.ts';
export { actorScopeLines, historyLine, specContextLines, specStatusLine } from './spec-context-text.ts';
export type { SpecKind } from './spec-opening-texts.ts';
export {
  CONTINUE_COLUMN,
  CONTINUE_LINE,
  CONTINUE_STEP,
  FEEDBACK_WRITTEN,
  FIX_COLUMN,
  FIX_LINE,
  FIX_STEP,
  OPENING_ACTOR,
  OPENING_COLUMN,
  OPENING_CRITIC,
  OPENING_NOTE_TITLE,
  OPENING_REFUSALS,
  PROJECT_HOOK_FILE,
  TICKET_FOLDERS,
  WHAT_SECTION,
  WHY_SECTION,
  WORK_WRITTEN,
  fixPlan,
  fixWhat,
  idPrefixOf,
  nextSpecId,
  openedAnswerText,
  openedSpecText,
  specNameOf,
} from './spec-opening-texts.ts';
export type { ActorOperationName, ArgsOf, OwnerQuestion, SessionOperationName } from './operation-schemas.ts';
export { ACTOR_OPERATION_DESCRIPTIONS, SESSION_OPERATION_DESCRIPTIONS, actorShapes, askedQuestions, sessionShapes } from './operation-schemas.ts';
export { withEngineKeys, withStoredKeys } from './stored-key-names.ts';
export {
  CONSTRAINTS_WRITER,
  LOG_SECTION,
  SUMMARY_OWNERS,
  escapeRefusal,
  plainBody,
  plainLine,
  refusedText,
  sectionRefusal,
  specNewRefusal,
  summaryRefusal,
  textRefusal,
  vaultPageRefusal,
} from './operation-refusals.ts';
export {
  ACTOR_REFUSALS,
  ANSWERED,
  FINAL_REVIEW_STOP,
  KNOWLEDGE_WRITER,
  POSTMORTEM_ACTION,
  POSTMORTEM_ACTIONS_STOP,
  alignedText,
  isSliceRole,
  readsOnly,
  unaskedIds,
  writesFinalReviewAt,
  writesHandOffAs,
} from './actor-operation-texts.ts';
export { CRITIC_LEVELS, closedSpecRefusal, criticLevelRefusal, pullRequestBody, pullRequestTitle, repositoryRelative } from './spec-record-texts.ts';
export type { CloseItem } from './close-items.ts';
export { CLOSE_FACT, CLOSE_ITEM, CLOSE_SEQUENCE, SPEC_NOT_CLOSED } from './close-items.ts';
export {
  ARCHIVE_FACT,
  ARCHIVE_QUESTION,
  ARCHIVE_YES,
  archiveDecisionLine,
  archivePlaceRefusal,
  archiveSkippedLine,
  CARD_MOVE,
  chosenArchivePlace,
  CLOSE_HOST_STEPS,
  DEVELOPER_ROUND,
  LOOP_BRANCH,
  loopBranchName,
  OWNER_QUESTIONS,
  SPEC_KIT,
  SPEC_STEPS,
  STEP_RUNNER,
} from './spec-flow-plan.ts';
export type { PendingPrompt, RunEvent, RunSnapshot, WrittenLine } from './run-snapshot.ts';
export { newSnapshot, runFields, runIdOf, runStatePlaces, SPEC_RUN_TABLE, statusLine } from './run-snapshot.ts';
export { paneTitle, runNameOf, runTitle, SECRET_NAME_REASON, TITLE_SEPARATOR } from './run-names.ts';
export { paneRole, rowRole, storedKeyOf } from './pane-roles.ts';
export { refusalText, runExists } from './run-claim-texts.ts';
export { backendChanged, notesFolderChanged, vaultChanged } from './notes-place-texts.ts';
export { HUNG_UP, INTERRUPTED } from './run-end-texts.ts';
export { RUN_LOCK_POLICY } from './run-lock-policy.ts';
export type { ProfileChoice } from './profile-choices.ts';
export { NAMED_REMOTES_ONLY, ROLE_PROFILES, SLICE_PROFILE_ROLE } from './profile-choices.ts';
export type { StepGitFacts } from './step-git-facts.ts';
export { runAnswerLine, runCountStop, slicesWithoutCount } from './agent-count-texts.ts';
export { AGENTS_STOP, ASK_ROUND_ENDS, CLARIFY_ANSWERED, REOPENED_STOP, WORK_STARTED } from './live-ask-texts.ts';
export { NO_TICK } from './postmortem-tick-texts.ts';
export type { ClosingActor } from './closing-actor.ts';
export { ANSWERING_ACTOR, CHECKING_ACTOR, QUESTION_ANSWERED } from './closing-actor.ts';
export { foreignMessage } from './foreign-line-texts.ts';
export { interruptedInstruction, OWNER_INTERRUPTED, OWNER_WORDS_DETAIL } from './owner-interrupt-texts.ts';
export { SPEC_LOG } from './spec-log.ts';
export { keptSliceLine, PLAN_SECTION_HEADING, SLICE_KEPT, sliceBranchOf, sliceWorktreeName, sliceWorktreeRefused } from './slice-texts.ts';
export type { CallDecision, CallJudge } from './call-decisions.ts';
export type { CallFactsReader, GitOverrides } from './call-facts.ts';
export type { CommitRules, CommitSettings } from './commit-rules.ts';
export type { CallPolicy, ModeLists, PlannedLaunch, PlannedOptions, PlannedSandbox, PlannedServer, UrlTargets } from './planned-launch.ts';
export {
  ASK_IN_RESULT,
  ASK_REFUSALS,
  ASSUMED_WORDS,
  assumedDecision,
  missingOwnerDescription,
  missingOwnerLabel,
  missingOwnerText,
  noOpenAnswer,
  OWNER_AWAY,
  QUESTION_WITHDRAWN,
} from './owner-ask-texts.ts';
export { COMMAND_MARK, finishedTold, HELP_LINES, nameRefused, nameTheTold, OWNER_COMMANDS, RENAME_USAGE, renamedReply, RUN_ENDING_REASON, runNameLine, TELL_USAGE, TOLD_COMMAND, toldEachReply, toldOneReply, unknownCommandText } from './owner-command-texts.ts';
export type { DeskSettings } from './desk-settings.ts';
export { DESK_SETTINGS } from './desk-settings.ts';
export type { DeskOperationName } from './desk-texts.ts';
export { DESK_KEY, DESK_OPERATION_DESCRIPTIONS, DESK_OPERATION_NAMES, deskShapes, deskSystemPrompt } from './desk-texts.ts';
export type { DeskExchange } from './desk-turn-texts.ts';
export {
  DESK_ASK_REFUSAL,
  DESK_CALL_REFUSAL,
  DESK_EXCHANGE_LIMIT,
  DESK_HAND_OFF_REFUSAL,
  DESK_STOP_REFUSAL,
  deskTurnPrompt,
  FORWARD_ONCE,
  forwardedAnswer,
  forwardTargetRefusal,
  NO_OPEN_DESK_TURN,
  NO_RECENT_LINES,
  noSectionText,
  NOTHING_YET,
  REPLY_SHOWN,
  unknownTargetRefusal,
} from './desk-turn-texts.ts';
export { RUN_EVENT_BYTES, RUN_EVENT_KINDS, RUN_EVENT_LINES } from './run-event-lines.ts';
export { DESK_LINE_LIMIT_BYTES, DESK_NOT_AVAILABLE, DESK_QUEUE_LIMIT, DESK_CAP_REACHED, DESK_STOPPED, deskFailedText, deskNotOpenedText, deskReplyLine, droppedLinesText, LINE_TOO_LONG, QUEUE_FULL } from './desk-line-texts.ts';
export type { QuestionBlock } from './clarify-answers.ts';
export { assumedAnswerLine, clarifyAnswerLine, openQuestion, questionBlocks, writeAnswers } from './clarify-answers.ts';
export { DISCOVERY_ANSWER_KEY, DISCOVERY_ASKER, DISCOVERY_LIMIT, DISCOVERY_REFUSALS, discoveryMark, discoveryMarks } from './discovery-questions.ts';
export { requiredLine, sentBack } from './step-lines.ts';
export {
  fetchedGitHost,
  GH_API_OWN_REPOSITORY,
  GH_AUTH_STATUS_TOKEN,
  GH_PLACEHOLDER_REPOSITORY,
  GH_READ_GROUPS,
  GH_RUN_DOWNLOAD,
  GH_SHOW_TOKEN,
  GIT_DRY_RUN,
  GIT_PULL_REFUSAL,
  ghAuthChange,
  ghOtherRepository,
  ghOutsideRead,
  notInOwnRepository,
  notOwnRepository,
  notOwnWorkTree,
  lfsConfigHeld,
  localRemote,
  LS_REMOTE_PROGRAM_REFUSAL,
  markerChange,
  NIX_SHELL_RUN,
  OUTSIDE_ALONE_AND_PLAIN,
  publicWebScheme,
  remoteOutsideHosts,
  RUN_PROGRAM,
  RUN_PROGRAM_CALL,
  SECRET_STORE_CALL,
  unreadableUrl,
} from './call-rule-words.ts';
export type { ActorOutcome, ActorStep, TurnLaunch } from './actor-turns.ts';
export { launchedStep, REVIEWED_ACTORS, reviewsBuilder } from './actor-turns.ts';
export { reachedLimitOf, reportedEnd, stoppedTurnEnd } from './actor-turn-ends.ts';
export type { ClaudeHomeFacts, ConfiguredServer, LaunchFacts, PlanPolicy, ProfilePolicy, ProfileStep, SecretSourceKind, SettingsFileFacts } from './launch-policy.ts';
export {
  CLAUDE_HOME_READS,
  CLAUDE_SETTINGS_FILES,
  CLAUDE_STATE_FILE,
  FETCH_DOMAIN,
  GIT_LINK,
  GIT_PARTS_THAT_RUN_CODE,
  HOME_CONFIGURATION_ROOT,
  NESTED_GIT_FOLDERS,
  POLICY_FILES_IN_A_REPOSITORY,
  SETTINGS_WIDENING_KEYS,
} from './policy-place-names.ts';
export {
  everyHostEntry,
  HOME_EXCLUDED_COMMANDS,
  homeGitHost,
  launchLevelChanged,
  localServerWithFileKeys,
  missingPlugins,
  missingSkills,
  pluginHooksWithFileKeys,
  profileGitHost,
  secretReadPlace,
  unconfiguredServer,
  wideningSettings,
} from './launch-refusal-texts.ts';
export { hungUpLine, interruptingText, laneStartedLine, LOG_WRITTEN, notWorkingText, paneOpenedText, permissionDetail, RUN_OWNER, SHOWN_KINDS, TOLD_WAITING, TURN_ROLE } from './run-control-texts.ts';
export type { BoundaryCritic, StepPhase } from './step-loop-texts.ts';
export {
  ACTOR,
  ACTOR_COLUMNS,
  ACTOR_CRITIC_LEVELS,
  ACTOR_NOTE_TITLES,
  acceptedLinesLine,
  acceptedRiskLine,
  actionsAnsweredAsk,
  actionsWaitingText,
  actorFailedText,
  agentCountOf,
  assumedDecisionLine,
  agentCountQuestion,
  autoAnswerQuestions,
  BODY_WRITTEN,
  BOUNDARY_CRITIC_ENDED,
  BOUNDARY_CRITIC_STARTED,
  BOUNDARY_CRITICS,
  BOUNDARY_MOVED,
  boundaryAsk,
  boundaryEndedLine,
  boundaryOwner,
  boundaryStartedLine,
  boundaryUnendedText,
  CLARIFY_ASK,
  CLARIFY_STOPPED,
  CLOSE_ASK,
  closeCommitFailedText,
  closedLeavingAutoLine,
  closeStoppedLine,
  CLOSING_STEP,
  LAUNCH_WRITES_HAND_OFF,
  CONTEXT_LIMIT_ENDED,
  criticAsk,
  criticOwner,
  CRITIQUE_SECTION,
  CRITIQUE_SETTLED,
  doneLine,
  failedAfterCloseLine,
  FEEDBACK_ASK,
  FINAL_REVIEW_ACCEPTED,
  FINAL_REVIEW_BODY_ASK,
  FINAL_REVIEW_WAITS_ON_OWNER,
  finalReviewQuestion,
  findingsBlock,
  FIX_ROW,
  freshPrompt,
  freshSessionLine,
  GO_ON_PROMPT,
  handOffAway,
  joinAsk,
  laneAsk,
  laneBackAsk,
  laneFailedText,
  laneNotStartedText,
  LAUNCH_STEP,
  LEAVING_AUTO,
  loopLimitDecisionLine,
  loopLimitQuestion,
  NO_FINAL_REVIEW,
  noFinalReview,
  noLaunchText,
  noOutcomeText,
  noProgressText,
  NOT_A_FIX,
  OWNER_ALLOWED,
  OWNER_ROUND_LIVE,
  ownerAcceptedLine,
  ownerWordsLine,
  pausedRowQuestions,
  pausedRowsWaitingText,
  permissionAnsweredLine,
  phaseSpanName,
  POSTMORTEM_ASK,
  postmortemActionQuestions,
  postmortemFailedText,
  QA_RED_LINE,
  QA_UNFINISHED,
  questionsWaitingText,
  reentriesAcceptedLine,
  REENTRY_STOP,
  resumedAfterLine,
  requestBeforeRunnerText,
  reviewerUnfinished,
  rowShownText,
  rowSkippedText,
  RUN_SUSPENDED,
  settleAsk,
  SLICE_RESUMED_ASK,
  STEP_PHASE,
  STOP,
  WORK_ASK,
  WRITTEN_CRITIC_LEVEL,
} from './step-loop-texts.ts';
export { notAStepText, SESSION_FLOW, sessionFlowRefusal, unreservedHost, WORKFLOW_ENDED } from './run-session-texts.ts';
export type { AgentShown, ShownSession, StepShown } from './shown-places.ts';
