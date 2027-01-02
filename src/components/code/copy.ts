import type { ComposerSubmissionPhase } from '../../../shared/composer-submission'
import type { UiLanguage } from '@/lib/ui-preferences'
import type { SessionIssue } from '../../../shared/session-resume'

export type TranscriptActionKind = 'edit' | 'read' | 'search' | 'execute' | 'fetch' | 'tool'

export interface CodeCopy {
  userInitiatedMessage: string
  newAgent: string
  search: string
  history: string
  kanban: string
  codex: string
  expandSidebar: string
  collapseSidebar: string
  pinSidebar: string
  unpinSidebar: string
  enterFocusMode: string
  exitFocusMode: string
  appModeOpen: string
  appModeTitle: string
  appModeDescription: string
  appModeRecommended: string
  appModeInstallTitle: string
  appModeInstallDescription: string
  appModeInstallAction: string
  appModeInstallStepOne: string
  appModeInstallStepTwo: string
  appModeInstallUnavailableTitle: string
  appModeInstallUnavailableInsecure: string
  appModeInstallUnavailableBrowser: string
  appModeFullscreenTitle: string
  appModeFullscreenDescription: string
  newSubagent: string
  subagent: string
  delegationDecision: string
  farmingActivity: Record<'delegate' | 'review' | 'board' | 'title' | 'organize', string>
  delegatedWork: string
  delegatedFinished: string
  delegatedFinishedCount: (count: number) => string
  delegatedProgress: (running: number, queued: number, review: number, blocked: number) => string
  delegatedUpdates: (count: number) => string
  taskProgressEstimate: (percent: number) => string
  taskProgressRingLabel: (percent: number, message?: string) => string
  taskProgressUpdated: (age: string) => string
  taskProgressLastActive: (age: string) => string
  showRelatedAgents: string
  hideRelatedAgents: string
  extractedText: string
  downloadOriginal: string
  showPastedTextInField: string
  quoteContextLabel: string
  quoteSelection: string
  quoteSelectFirst: string
  quoteSelectionTooLong: string
  quoteInParent: string
  nativeChildDescription: string
  relatedWaitingPermission: string
  questionLocateFailed: string
  questionAnswered: string
  questionSkipped: string
  questionUnavailable: string
  questionClosed: string
  questionDetails: string
  questionPending: string
  questionAsyncHint: string
  questionCount: (count: number) => string
  questionLater: string
  questionSkip: string
  questionOpenLink: string
  questionUnsupportedLink: string
  questionContinue: string
  questionWaiting: string
  questionSubmit: string
  questionExpand: string
  questionCollapse: string
  questionRunning: string
  questionSubmitting: string
  questionUncertain: string
  questionFailed: string
  questionChoose: string
  questionRequired: (label: string) => string
  relatedWaitingInput: string
  relatedStatusUnavailable: string
  relatedFinished: (count: number) => string
  archiveFinishedRelated: string
  relatedOpenDetails: string
  relatedShowMore: string
  relatedShowLess: string
  askInSubagent: string
  terminalView: string
  transcriptView: string
  chooseLaunchHome: string
  launchDefaultHome: string
  chatWideWidth: string
  chatStandardWidth: string
  switchToTerminal: string
  switchToChat: string
  collapseComposer: string
  restoreComposer: string
  expandComposer: string
  closeExpandedComposer: string
  editMessage: string
  agentOpeningResume: string
  agentOpeningWaiting: string
  agentOpeningChecking: string
  agentOpeningFailed: string
  agentOpeningUncertain: string
  agentOpeningLeaveNote: string
  agentOpeningCheck: string
  agentOpeningIssues: Record<SessionIssue, { title: string; help: string }>
  agentOpeningPreview: string
  agentOpeningDetails: string
  agentChatStarting: string
  agentTranscriptSyncing: string
  agentTranscriptPeerReceipts: (count: number) => string
  agentTranscriptPeerBodyUnavailable: string
  agentTranscriptUnavailable: string
  agentTranscriptEmpty: string
  agentTranscriptImageGroup: (count: number) => string
  imageUnavailable: (label: string) => string
  agentTranscriptWaiting: string
  agentTranscriptMissingFinalReply: string
  agentTranscriptInterrupted: string
  agentTranscriptUsageLimit: string
  agentTranscriptUsageLimitHelp: string
  agentTranscriptProcess: string
  independentTask: string
  awaitedCommand: string
  scheduledTaskLabel: string
  stopCurrentTurn: string
  stopSubagent: string
  stopSubagentFailed: string
  backgroundTurnStopScope: string
  backgroundTaskDetails: string
  backgroundStopRequested: string
  requestBackgroundTaskStop: (name: string) => string
  stopBackgroundTask: (name: string) => string
  detachedCommandActivity: (count: number) => string
  backgroundCommandActivity: (count: number) => string
  scheduledWakeCountdownMinutes: (minutes: number) => string
  scheduledWakeCountdownSoon: string
  scheduledWakeActivity: (count: number, countdown?: string) => string
  scheduledTasksTruncated: (shown: number, total: number) => string
  agentTranscriptBackgroundWorking: string
  agentTranscriptBackgroundRun: string
  agentTranscriptBackgroundWorkingFor: (duration: string) => string
  agentTranscriptBackgroundWorkedFor: (duration: string) => string
  agentTranscriptSyncingLive: string
  agentTranscriptWorking: string
  agentTranscriptLastActivity: (title: string) => string
  agentTranscriptThinking: string
  agentTranscriptRepeatedResponse: string
  agentTranscriptRepeatedThought: string
  agentTranscriptRunning: string
  agentTranscriptReading: string
  agentTranscriptSearching: string
  agentTranscriptEditing: string
  agentTranscriptPlanActive: string
  agentTranscriptPlanProgress: (completed: number, total: number) => string
  agentTranscriptFetching: string
  agentTranscriptUsingTool: string
  agentTranscriptActionRunning: (title: string) => string
  agentTranscriptActionFailed: (title: string) => string
  agentTranscriptActivityJustNow: string
  agentTranscriptActivityAgo: (duration: string) => string
  agentTranscriptTerminalStatusUnavailable: string
  agentTranscriptRetryTerminalStatus: string
  agentTranscriptActionGroup: (counts: ReadonlyMap<TranscriptActionKind, number>) => string
  agentTranscriptDuration: (minutes: number, seconds: number) => string
  agentTranscriptWorkingFor: (duration: string) => string
  agentTranscriptWorkedFor: (duration: string) => string
  agentTranscriptCompactingContext: string
  agentTranscriptSteerCount: (count: number) => string
  agentTranscriptProcessCount: (count: number) => string
  agentTranscriptCollaborationInProgress: string
  agentTranscriptCollaborationHeading: string
  agentTranscriptCollaborationCompleted: string
  agentTranscriptCollaborationInterrupted: string
  agentTranscriptCollaborationFailed: string
  agentTranscriptCollaborationPending: string
  agentTranscriptCollaborationClosed: string
  agentTranscriptCollaborationActionCompleted: string
  agentTranscriptCollaborationPauseRequested: string
  agentTranscriptCollaborationChildCount: (count: number) => string
  agentTranscriptCollaborationRecorded: string
  agentTranscriptCollaborationStarted: string
  agentTranscriptCollaborationUpdated: string
  agentTranscriptCollaborationRecipient: (name: string) => string
  agentTranscriptCollaborationOpenPeer: string
  agentTranscriptCollaborationCancelled: string
  agentTranscriptCollaborationMessageCount: (count: number) => string
  agentTranscriptCollaborationUnknown: string
  agentTranscriptCollaborationSending: string
  agentTranscriptMessageExpand: string
  agentTranscriptMessageLoadFailed: string
  agentTranscriptCollaborationEarlierActivities: (count: number) => string
  agentTranscriptCollaborationEarlierEvidence: (count: number) => string
  agentTranscriptCopyDetails: string
  agentTranscriptCopiedDetails: string
  agentTranscriptCopyAnswer: string
  agentTranscriptCopiedAnswer: string
  agentTranscriptFork: string
  agentTranscriptForkedFromAgent: string
  agentTranscriptModelChanged: string
  agentTranscriptModelBoundaryUnavailable: string
  agentTranscriptForkBoundaryUnavailable: string
  agentTranscriptReviewChanges: string
  agentTranscriptReviewAndCommit: string
  agentTranscriptReviewAndCommitPrompt: string
  agentTranscriptGitDiff: string
  agentTranscriptGitDiffLastCommit: string
  agentTranscriptShowChanges: string
  agentTranscriptShowMoreChanges: (count: number) => string
  agentTranscriptLoadingChanges: string
  agentTranscriptChangesUnavailable: string
  agentTranscriptTechnicalDetails: string
  agentTranscriptChangeKept: string
  agentTranscriptChangeReverted: string
  agentTranscriptShowMoreFiles: (count: number) => string
  agentTranscriptJumpToTurnStart: string
  codexGoalTitle: string
  codexGoalEmpty: string
  codexGoalOpen: string
  codexGoalObjective: string
  codexGoalStatus: string
  codexGoalTokenBudget: string
  codexGoalNoBudget: string
  codexGoalUsage: (tokens: number, seconds: number) => string
  codexGoalStatusLabel: (status: string) => string
  codexGoalEdit: string
  codexGoalStart: string
  codexGoalStop: string
  codexGoalDelete: string
  codexGoalSave: string
  codexGoalClear: string
  codexGoalSaving: string
  searchProjectsOrAgents: string
  searchAll: string
  searchCurrentAgents: string
  searchSessionHistory: string
  searchResultType: string
  searchFileScope: string
  searchNoFiles: string
  searchFilesAndFolders: string
  searchFolders: string
  searchCodeContents: string
  searchCodeContentsPlaceholder: string
  searchMatchCase: string
  searchWholeWord: string
  searchRegex: string
  searchAllProjects: string
  searchPathFilterPlaceholder: string
  searchContentMatchesSummary: (matches: number, files: number) => string
  searchContentEmpty: string
  searchInvalidRegex: (detail: string) => string
  checkpointTitle: string
  checkpointCount: (count: number) => string
  checkpointTurnLabel: string
  checkpointSafetyBackup: string
  checkpointFilesChanged: (count: number) => string
  checkpointUndoTurn: string
  checkpointRestoreAfter: string
  checkpointConfirmUndo: string
  checkpointConfirmRestoreAfter: string
  checkpointConfirmButton: string
  checkpointRestoring: string
  checkpointBusyHint: string
  checkpointRestoredSummary: (files: number, hasSafetyBackup: boolean) => string
  checkpointNoDiff: string
  openingDirectory: string
  searchDirectoryOpenFailed: (path: string) => string
  searchWorkingDirectory: string
  clearSearch: string
  projectsAndAgents: string
  noAgentsYet: string
  noMatchingProjectsOrAgents: string
  openNavigation: string
  closeNavigation: string
  resizeNavigation: string
  resizeAgentSidePanel: string
  openOptions: string
  openSettings: string
  agentActions: string
  appearanceSystem: string
  appearanceLight: string
  appearanceDark: string
  appearancePaper: string
  languageEnglish: string
  languageChinese: string
  dynamicPinning: string
  followUp: string
  markFollowUp: string
  unmarkFollowUp: string
  pinAgent: string
  unpinAgent: string
  pinProject: string
  unpinProject: string
  copyPath: string
  revealInFinder: string
  revealInFinderFailed: string
  createPermanentWorktree: string
  worktreeCreation: {
    title: string; branch: string; source: string; directory: string; create: string; creating: string;
    checking: string; checkout: string; register: string; minimize: string;
    verifying: string; unconfirmed: string; checkStatus: string; useDefault: string; elapsed: string;
    open: string; created: string; previewFailed: string; storageFailed: string;
  }
  permanentWorktreeCreated: string
  permanentWorktreeFailed: string
  markAllAsRead: string
  renameAgent: string
  renameProject: string
  createBrowser: string
  createIsolatedDesktop: string
  archiveAgent: string
  reorderAgentFailed: string
  changesRestored: string
  changesUnconfirmed: string
  reorderProjectFailed: string
  markAsUnread: string
  copyWorkingDirectory: string
  copiedWorkingDirectory: string
  copyFailed: string
  sharePage: string
  copyReadOnlyShareLink: string
  readOnlyShareExpires: (expiresAt: number) => string
  copiedReadOnlyShareLink: (expiresAt: number) => string
  scanToOpenOnPhone: string
  readOnlyShareLinkReady: string
  readOnlyShareCopyFailed: string
  readOnlyShareCopyUncertain: string
  copiedShareLink: string
  shareLinkVisibility: string
  copyFullAccessShareLink: string
  copiedFullAccessShareLink: string
  rotateOwnerToken: string
  rotatingOwnerToken: string
  rotateOwnerTokenFailed: string
  shareQrFullAccessWarning: string
  shareQrReadOnlyWarning: string
  shareLinkFailed: string
  sharedLocationUnavailable: (path: string) => string
  sharedFileFallback: (path: string) => string
  shareLinkExpired: string
  refreshShareLink: string
  brandStoryOrigin: string
  brandStoryPurpose: string
  brandGithub: string
  brandStarSupport: string
  brandStarAction: string
  brandStarring: string
  brandFlowerReplay: string
  brandStarOpenGithub: string
  renameInstance: string
  instanceNameTitle: string
  instanceNameDescription: string
  instanceNamePlaceholder: string
  instanceNameSaveFailed: string
  mobileShareTitle: string
  mobileForwardTitle: string
  mobileForwardHint: string
  mobileShareCopyAction: string
  mobileShareCopied: string
  mobileInstallTitle: string
  mobileInstallChromeHint: string
  mobileInstallShareStep: string
  mobileInstallMoreStep: string
  mobileInstallAddStep: string
  mobileInstallOpenStep: string
  mobileShareInstalled: string
  forkSameWorktree: string
  handoffAgent: string
  handoffFrom: (name: string) => string
  handoffContext: string
  handoffReadFirst: string
  handoffWorkspace: string
  agentRuntimeLabel: (name: string) => string
  handoffDescription: string
  handoffSourceUnavailable: string
  handoffHomeUnavailable: string
  handoffFailed: string
  handingOff: string
  forkNewWorktree: string
  newWorktreeFork: string
  scheduledTask: string
  archiveAgentQuestion: string
  openSession: string
  pinChat: string
  unpinChat: string
  archiveChat: string
  archivedChat: string
  viewArchivedChat: string
  undoArchiveChat: string
  undoArchiveTimedOut: string
  archiveChats: string
  archiveProject: string
  removeProject: string
  removeProjectQuestion: (name: string) => string
  removeProjectDescription: string
  removeProjectAgents: (count: number) => string
  removeProjectSessions: (count: number) => string
  removeProjectFiles: (count: number) => string
  removeProjectUnsavedChanges: string
  archiveAndRemoveProject: string
  removingProject: string
  removeProjectInventoryUnavailable: string
  removeProjectArchiveAgentsFailed: string
  removeProjectArchiveSessionsFailed: string
  removeProjectCloseFilesFailed: string
  removeProjectFailed: string
  deleteWorktree: string
  deleteWorktreeQuestion: string
  deleteWorktreeDescription: string
  forceDelete: string
  cancel: string
  retry: string
  reconnect: string
  save: string
  saving: string
  deleting: string
  acknowledgeUnprovenAcpExit: string
  acknowledgeUnprovenAcpExitDescription: (title: string) => string
  permissionModeLabel: (value: string, fallback: string) => string
  permissionModeDescription: (value: string, fallback: string) => string
  acpModeLabel: (value: string, fallback: string) => string
  acpModeDescription: (value: string, fallback: string) => string
  reasoningOptionLabel: (value: string, fallback: string) => string
  serviceTierLabel: (value: string, fallback: string) => string
  serviceTierDescription: (value: string, fallback: string) => string
  messageMode: string
  goalMode: string
  goal: {
    status: Record<string, string>
    edit: string
    pause: string
    resume: string
    clear: string
    complete: string
    keep: string
    confirm: string
    clearPrompt: string
    saveResume: string
    pauseSave: string
    usage: string
    budget: string
    elapsed: string
    turns: string
    timeUnits: [string, string, string]
    native: string
    restart: string
    command: string
    autopilot: string
    persistent: string
    prompt: string
    readOnly: string
    changed: string
    unavailable: string
    uncertain: string
    exists: string
    context: string
    required: string
    limit: (length: number) => string
  }
  planMode: string
  askFollowUpChanges: string
  signIn: {
    title: (name: string) => string
    authenticate: string
    pending: string
    credentials: string
    configure: (vars?: string) => string
    deviceAction: string
    browserAction: string
    useKey: string
    keyMissing: string
    terminal: string
    waiting: string
    starting: string
    input: string
    send: string
    sendFailed: string
  }
  shellCommandPlaceholder: string
  describeAgentGoal: string
  describePlanFirst: string
  openAgentTerminalFirst: string
  queuedMessages: (count: number) => string
  sendQueuedMessage: string
  steerQueuedMessage: string
  discardQueuedMessage: string
  discardUnconfirmedMessage: string
  editQueuedMessage: string
  messageAwaitingAcceptance: string
  messageNotAccepted: string
  messageQueuedForDelivery: string
  messageOutcomeUnknown: string
  messageOutcomeUnconfirmed: string
  checkSubmission: string
  submissionQueueFull: string
  addContext: string
  attachFile: string
  fileContext: string
  acpSignOut: string
  acpSigningOut: string
  acpSignOutDescription: string
  setObjective: string
  planFirst: string
  clearComposerMode: string
  agentPermissionMode: string
  permissionsPrompt: string
  permissionProfileSavedForNextLaunch: string
  permissionProfileRestarting: string
  runtimeSwitchIdentityUnavailable: string
  runtimeSwitchPending: string
  runtimeSwitchActiveTurn: string
  runtimeSwitchUnconfirmed: string
  runtimeModeRestarting: string
  terminalProfileApplying: string
  terminalProfileApplied: string
  terminalProfileFailed: (message: string) => string
  configurationDeferred: string
  permissionDeferred: string
  sessionSettingsDeferred: string
  agentRestartTimedOut: string
  permissionRestartHint: string
  modelAndReasoning: string
  reasoning: string
  speed: string
  startDictation: string
  stopDictation: string
  speechUnsupported: string
  mobileDictationHint: string
  submissionPhases: Record<ComposerSubmissionPhase, string>
  sendingMessage: string
  sendMessage: string
  interruptAgent: string
  startOrSelectAgent: string
  startOrSelectAgentDescription: string
  emptyWorkspaceWelcome: string
  emptyWorkspaceWelcomeDescription: string
  emptyWorkspaceContinue: string
  emptyWorkspaceContinueDescription: string
  emptyWorkspaceNewAgentDescription: string
  plugins: string
  emptyWorkspacePluginsDescription: string
  emptyWorkspaceKanbanDescription: string
  emptyWorkspaceSearchDescription: string
  emptyWorkspaceShareDescription: string
  emptyWorkspaceFocus: string
  emptyWorkspaceFocusDescription: string
  emptyWorkspaceCollapseDescription: string
  historySummary: (workspaces: number, projects: number, archived: number, sessions: number) => string
  searchHistory: string
  noHistoryYet: string
  noHistoryDescription: string
  historyAgents: string
  historyPagination: string
  historyPageStatus: (page: number, totalPages: number, totalItems: number, hasMore: boolean) => string
  historyProviderSessionTotal: (total: number) => string
  previousPage: string
  nextPage: string
  agentSessions: string
  recentWorkspaces: string
  agentsSessionsSummary: (agents: number, sessions: number) => string
  projectAgentsSummary: (agents: number, unread: number, running: number) => string
  restore: string
  continueRun: string
  open: string
  openOnMainPage: string
  archived: string
  pinned: string
  unread: string
  browserTabUnread: (count: number) => string
  showMore: string
  showMoreAgents: (count: number) => string
  showMoreAgentSessions: (count: number) => string
  showLess: string
  historyExpandProjects: string
  historyCollapseProjects: string
  historyOtherDirectories: (count: number) => string
  historySyncingSessions: string
  historySessionLabel: string
  showAgents: string
  hideAgents: string
  latest: string
  upgrade: string
  updating: string
  retryUpdate: string
  checkForUpdates: string
  updateFailed: string
  upgradeToVersion: (version: string) => string
  sessionFallbackTitle: (providerName?: string) => string
  resumeSessionAria: (title: string) => string
  resultsCount: (count: number) => string
  noMatchingAgents: string
  noMatchingSearchResults: string
  fileSearchUnavailable: (count: number) => string
  fileSearchIncomplete: string
  searchQueryTooLong: string
  searchFileOpenFailed: (path: string) => string
  openingFile: string
  searchHint: string
  searchEmptyTitle: string
  searchEmptyDescription: string
  agents: string
  files: string
  mainRepository: string
  reviewUntracked: string
  loadMoreChanges: string
  submoduleVersionChange: string
  partialChanges: string
  partialChangesDescription: string
  repositoryUnavailable: string
  repositoryUninitialized: string
  historyRepository: string
  submodule: string
  submoduleUninitialized: string
  stagedChanges: string
  unstagedChanges: string
  stagedAndUnstagedChanges: string
  changes: string
  changedFiles: string
  trackedChanges: string
  untrackedChanges: string
  reviewChanges: string
  refreshChanges: string
  worktrees: string
  showWorktrees: string
  worktreeCurrent: string
  worktreeMain: string
  worktreeDetached: string
  worktreeLocked: string
  worktreePrunable: string
  worktreeLoadFailed: string
  branches: string
  branchLoadFailed: string
  branchSwitching: string
  branchSwitchSucceeded: (branch: string) => string
  branchSwitchFailed: string
  branchSwitchUncertain: string
  branchStateChanged: string
  branchCheckedOutElsewhere: (workspace: string) => string
  branchInventoryTruncated: string
  branchBlockedNotMainWorktree: string
  branchBlockedDirtyWorktree: (count: number) => string
  branchBlockedDirtyEditors: string
  branchBlockedActiveAgents: string
  branchBlockedPendingStarts: string
  branchBlockedNoSwitchableBranch: string
  gitHistory: string
  gitHistoryEmpty: string
  gitHistoryNotRepository: string
  gitHistoryLoadMore: string
  gitHistoryView: string
  gitHistoryCurrentScope: string
  gitHistoryAllScope: string
  gitHistoryCurrentBranch: string
  gitHistoryAllBranches: string
  gitHistoryCommitMessage: string
  gitHistoryParent: string
  gitHistoryRootCommit: string
  gitHistoryReviewCommit: string
  gitHistoryCommitChanges: (count: number) => string
  gitHistoryNoChanges: string
  gitHistoryChangesTruncated: string
  searchOrPathLine: string
  searchFilesOrJump: string
  closeFileSearch: string
  visibleFileDirectory: string
  searchInDirectory: string
  searchThisDirectory: string
  openEditors: string
  loading: string
  slashCatalogUnavailable: string
  currentInfoLoadFailed: string
  searching: string
  noMatches: string
  searchIgnoredFolders: string
  searchIncomplete: (timeoutMs: number) => string
  terminalSearchPlaceholder: string
  terminalSearchPrevious: string
  terminalSearchNext: string
  terminalSearchClose: string
  terminalSearchCaseSensitive: string
  terminalSearchWholeWord: string
  terminalSearchRegex: string
  terminalSearchNoResults: string
  terminalSearchResults: (current: number, total: number) => string
  terminalRecoveryRequesting: string
  terminalRecoveryInstalling: string
  terminalRecoveryRetrying: (delaySeconds: number) => string
  terminalRecoveryElapsed: (seconds: number) => string
  terminalRecoveryAttempt: (attempt: number) => string
  resumeAgent: string
  resumeStoppedTitle: string
  resumeStoppedDescription: string
  resumeStoppedEmpty: string
  resumeStoppedLoadFailed: string
  resumeStoppedIncomplete: string
  resumeStoppedLoadMore: string
  terminalStopped: string
  terminalSessionUnavailable: string
  acpPermissionAllow: string
  acpPermissionTitle: string
  acpPermissionTool: string
  file: string
  folder: string
  go: string
  moreMatchesOmitted: string
  containsUncommittedChanges: string
  changedOnDisk: string
  symbolicLink: string
  symbolicLinkTarget: (target: string) => string
  externalSymbolicLinkReadOnly: string
  externalFileReadOnly: string
  shareViewReadOnly: string
  fileReadOnly: string
  largeFileReadOnly: string
  largeFileTruncated: string
  htmlPreviewTooLarge: string
  htmlPreviewFailed: string
  unsavedChanges: string
  gitStatus: (status: string) => string
  renameEntry: (name: string) => string
  fileActions: (name: string) => string
  newFile: string
  newFolder: string
  refreshFiles: string
  refreshingFiles: string
  filesRefreshed: string
  filesRefreshFailed: string
  spreadsheetLoading: string
  blend: Record<'preview' | 'loading' | 'failed' | 'large' | 'unsupported' | 'webgl' | 'curves' | 'wire' | 'full' | 'reset', string>
  videoPlaybackFailed: string
  videoExpand: string
  videoRestore: string
  videoOpenFile: string
  audioPlaybackFailed: string
  audioFormat: (format: string) => string
  audioPlay: string
  audioPause: string
  audioSeek: string
  saveAudioCopy: string
  audioUnavailable: (label: string) => string
  videoUnavailable: (label: string) => string
  spreadsheetSheet: string
  spreadsheetFind: string
  spreadsheetFindPlaceholder: string
  spreadsheetNoMatch: string
  spreadsheetAddress: string
  spreadsheetCopy: string
  spreadsheetCopied: string
  spreadsheetCopyFailed: string
  spreadsheetQuoteTooLarge: string
  spreadsheetQuoteUnavailable: string
  spreadsheetRowsColumns: (rows: number, columns: number) => string
  spreadsheetFormulaNoCache: string
  spreadsheetMissingFormulaCaches: (count: number) => string
  spreadsheetHiddenContent: string
  spreadsheetHidden: string
  spreadsheetParseFailed: string
  refresh: string
  rename: string
  copyRelativePath: string
  copyAbsolutePath: string
  copyShareUrl: string
  delete: string
  deleteFolderContents: (path?: string) => string
  deleteFile: (path?: string) => string
  saveFile: string
  savingFile: string
  reloadFile: string
  overwriteChangedFile: string
  openFileDiff: string
  openFileDiffFor: (path: string) => string
  closeDiff: string
  diffNavigation: string
  previousDiffChange: string
  nextDiffChange: string
  openFilePreview: string
  showFileSource: string
  enableWordWrap: string
  disableWordWrap: string
  openMarkdownPreview: string
  showMarkdownSource: string
  openMarkdownSplitPreview: string
  closeMarkdownSplitPreview: string
  useWideMarkdownLayout: string
  useReadableMarkdownWidth: string
  markdownPreviewFor: (path: string) => string
  markdownFrontMatter: string
  markdownHeadingAnchor: string
  markdownOutline: string
  markdownCloseOutline: string
  markdownBackToTitle: (title: string) => string
  markdownOpenOutline: (title: string) => string
  markdownToggleHeading: (name: string, expanded: boolean) => string
  mermaidDiagram: string
  mermaidDiagramControls: string
  mermaidGenerating: string
  mermaidIncomplete: string
  mermaidRetry: string
  mermaidErrorDetails: string
  mermaidRendering: string
  mermaidRenderFailed: string
  mermaidLoadFailed: string
  reloadPage: string
  fileEditorLoadFailed: string
  mermaidZoomIn: string
  mermaidZoomOut: string
  mermaidPanMode: string
  mermaidEnterFullscreen: string
  mermaidExitFullscreen: string
  mermaidResetView: string
  mermaidActualSize: string
  mermaidFitView: string
  mermaidFit: string
  codeBlockCopy: string
  codeBlockCopying: string
  codeBlockCopied: string
  codeBlockCopiedCurrent: string
  codeBlockCopyFailed: string
  codeBlockCopyUncertain: string
  mermaidCopySource: string
  mermaidCopiedSource: string
  fileDiff: string
  diffInline: string
  diffSideBySide: string
  loadingDiff: string
  noFileDiff: string
  diffUnavailable: string
  binaryDiffUnavailable: string
  diffTooLarge: string
  deletedFileDiffOnly: string
  showGitBlame: string
  hideGitBlame: string
  gitBlameAnnotations: string
  gitBlameDetails: string
  filePath: string
  editorFor: (path: string) => string
  revealInExplorer: (path: string) => string
  previewFor: (path: string) => string
  author: string
  commit: string
  date: string
  line: string
  unknown: string
  uncommitted: string
  closeBlameDetails: string
  cut: string
  copy: string
  paste: string
  selectAll: string
  annotateWithBlame: string
  checkingBlameCapability: string
  retryBlameCapability: string
  hideBlame: string
  openLineChangesWithPreviousRevision: string
  openLineChangesWithWorkingFile: string
  goToDefinition: string
  findReferences: string
  goToImplementation: string
  callHierarchy: string
  typeHierarchy: string
  documentSymbols: string
  workspaceSymbols: string
  incomingCalls: string
  outgoingCalls: string
  supertypes: string
  subtypes: string
  languageServerSavedFilesOnly: string
  languageServerUnavailable: string
  languageServerNoResults: string
  languageServerSearchPrompt: string
  languageServerResultsTruncated: (limit: number) => string
  hierarchyRoot: string
  hierarchyNoChildren: string
  hierarchyLoadingChildren: string
  expandHierarchyNode: (name: string) => string
  collapseHierarchyNode: (name: string) => string
  languageServerSearchSymbols: string
  languageServerFeatureUnavailable: string
  resizeLanguageServerPanel: string
  lineChanges: string
  loadingLineChanges: string
  noLineChanges: string
  closeLineChanges: string
  close: string
  sessionNoticeDismissFailed: string
  closeFile: (path: string) => string
  closeOthers: string
  closeToRight: string
  closeSaved: string
  closeAll: string
  saveBeforeCloseTitle: (nameOrCount: string) => string
  saveBeforeCloseDescription: string
  dontSave: string
  loadingBlame: string
  blameUnsavedChanges: string
  blameDiffChanged: string
  blameFileChanged: string
  notGitRepository: string
  noCommittedLines: string
  cursorPosition: (line: number, column: number) => string
  editorErrorCount: (count: number) => string
  editorWarningCount: (count: number) => string
  startMainAgent: string
  startNewAgent: string
  loadingAgents: string
  agentListUnavailable: string
  noSupportedAgentsFound: string
  resumePreviousMainAgent: string
  codingAgents: string
  otherAgents: string
  workspace: string
  workspaceRequired: string
  workspacePathPlaceholder: string
  chooseWorkspaceDirectory: string
  workspaceDirectoryBrowserFailed: string
  workspaceDirectoryBrowserHostHint: string
  workspaceDirectoryBrowserGo: string
  workspaceDirectoryBrowserParent: string
  workspaceDirectoryBrowserEmpty: string
  workspaceDirectoryBrowserTruncated: string
  workspaceDirectoryBrowserSelect: string
  workspaceMissingTitle: string
  workspaceMissingDescription: string
  workspaceCreateAndStart: string
  workspaceCreating: string
  workspaceCreateFailedTitle: string
  workspaceCreateForbiddenDescription: string
  workspaceCreateFailedDescription: string
  returnToWorkspace: string
  recentWorkspacesLower: string
  starting: string
  start: string
  back: string
  backToAgent: string
  showAgentSidePanel: string
  hideAgentSidePanel: string
  goBack: string
  goForward: string
  backendConnecting: string
  backendActionPending: string
  backendConnectionLost: string
  backendConnectionUnavailable: string
  backendBusinessRecovering: string
  backendBusinessUnavailable: string
}

const EN_COPY: CodeCopy = {
  userInitiatedMessage: 'User initiated',
  newAgent: 'New Agent',
  search: 'Search',
  history: 'History',
  kanban: 'Kanban',
  codex: 'Farming Code',
  expandSidebar: 'Expand sidebar',
  collapseSidebar: 'Collapse sidebar',
  pinSidebar: 'Keep sidebar visible in narrow windows',
  unpinSidebar: 'Allow sidebar to hide in narrow windows',
  enterFocusMode: 'Enter focus mode',
  exitFocusMode: 'Exit focus mode',
  appModeOpen: 'App mode and fullscreen',
  appModeTitle: 'Use Farming without browser controls',
  appModeDescription: 'Use a clean app window where the browser supports it, or fullscreen temporarily.',
  appModeRecommended: 'Recommended',
  appModeInstallTitle: 'Install Farming 2',
  appModeInstallDescription: 'Opens as its own window without tabs, the address bar, or browser extensions.',
  appModeInstallAction: 'Install Farming 2',
  appModeInstallStepOne: 'Open Chrome’s ⋮ menu, then choose “Cast, save and share”.',
  appModeInstallStepTwo: 'Choose “Install page as app”, then open Farming 2 from its app icon.',
  appModeInstallUnavailableTitle: 'Browser app installation is unavailable',
  appModeInstallUnavailableInsecure: 'This deployment uses an insecure HTTP connection, so the browser cannot install it as an app.',
  appModeInstallUnavailableBrowser: 'This browser has not provided an app-install prompt for this deployment.',
  appModeFullscreenTitle: 'Fullscreen for now',
  appModeFullscreenDescription: 'Hide browser controls for this window. Press Esc to leave fullscreen.',
  newSubagent: 'New Subagent',
  subagent: 'Subagent',
  delegationDecision: 'Needs input',
  farmingActivity: { delegate: 'Delegating work', review: 'Reviewing subagent work', board: 'Working with the board', title: 'Naming this chat', organize: 'Coordinating work' },
  delegatedWork: 'Subagents',
  delegatedFinished: 'Finished',
  delegatedFinishedCount: count => `${count} finished`,
  delegatedProgress: (running, queued, review, blocked) => [
    running && running + ' running', queued && queued + ' queued', review && review + ' in review', blocked && blocked + ' blocked',
  ].filter(Boolean).join(' · '),
  delegatedUpdates: count => count === 1 ? '1 subagent reported back' : count + ' subagents reported back',
  taskProgressEstimate: percent => `Estimated progress · ${percent}%`,
  taskProgressRingLabel: (percent, message) => message
    ? `Estimated progress ${percent}%: ${message}`
    : `Estimated progress ${percent}%`,
  taskProgressUpdated: age => `Progress updated ${age}`,
  taskProgressLastActive: age => `Last active ${age}`,
  showRelatedAgents: 'Show resources and subagents',
  hideRelatedAgents: 'Hide resources and subagents',
  extractedText: 'Extracted text',
  downloadOriginal: 'Download original',
  showPastedTextInField: 'Show in text field',
  quoteContextLabel: 'Quoted text',
  quoteSelection: 'Quote in chat',
  quoteSelectFirst: 'Select code in the editor first.',
  quoteSelectionTooLong: 'Selection is too long to attach. Select at most 6,000 characters.',
  quoteInParent: 'Quote in parent chat',
  nativeChildDescription: 'Delegated task · The parent Agent controls this conversation.',
  relatedWaitingPermission: 'Waiting for approval',
  questionLocateFailed: 'Could not locate this question in the available conversation history.',
  questionAnswered: 'Answered',
  questionSkipped: 'Skipped',
  questionUnavailable: 'Currently unavailable to answer',
  questionClosed: 'This request has ended',
  questionDetails: 'Optional details',
  questionPending: 'Awaiting answer',
  questionAsyncHint: 'You can answer while this turn is running.',
  questionCount: count => `${count} pending question${count === 1 ? '' : 's'}`,
  questionLater: 'Answer later',
  questionSkip: 'Skip',
  questionOpenLink: 'Open link',
  questionUnsupportedLink: 'The Agent provided an unsupported link.',
  questionContinue: 'Continue',
  questionWaiting: 'Waiting for the Agent to confirm completion…',
  questionSubmit: 'Submit answer',
  questionExpand: 'Expand',
  questionCollapse: 'Collapse questions',
  questionRunning: 'Running',
  questionSubmitting: 'Submitting…',
  questionUncertain: 'Answer status unconfirmed. Refresh to check before trying again.',
  questionFailed: 'Could not submit the answer.',
  questionChoose: 'Choose…',
  questionRequired: label => `Please complete ${label}.`,
  relatedWaitingInput: 'Waiting for input',
  relatedStatusUnavailable: 'Status unavailable',
  relatedFinished: count => `Finished · ${count}`,
  archiveFinishedRelated: 'Archive finished subagents in this sidebar',
  relatedOpenDetails: 'Open subagent details',
  relatedShowMore: 'Show more',
  relatedShowLess: 'Show less',
  askInSubagent: 'Ask in subagent',
  terminalView: 'Terminal',
  transcriptView: 'Chat',
  chooseLaunchHome: 'Right-click to choose a Home',
  launchDefaultHome: 'Default Home',
  chatWideWidth: 'Wide layout',
  chatStandardWidth: 'Restore standard width',
  switchToTerminal: 'Switch to Terminal',
  switchToChat: 'Switch to Chat',
  collapseComposer: 'Hide input',
  restoreComposer: 'Show input',
  expandComposer: 'Expand message editor',
  closeExpandedComposer: 'Collapse',
  editMessage: 'Edit message',
  agentOpeningResume: 'Resuming session…',
  agentOpeningWaiting: 'Waiting for Agent state…',
  agentOpeningChecking: 'Checking resume status…',
  agentOpeningFailed: 'Unable to open this session',
  agentOpeningUncertain: 'The resume outcome is uncertain. Check its status before continuing.',
  agentOpeningLeaveNote: 'You can go back or open something else. This does not stop the Agent.',
  agentOpeningCheck: 'Check status',
  agentOpeningIssues: {
    session_external_writer: { title: 'Another client is using this session', help: 'Close the session in the other app, CLI or IDE, then reconnect.' },
    session_local_owner: { title: 'Another Farming Agent has this session open', help: 'Return to the active Agent or reconnect after it releases the session.' },
    session_missing: { title: 'Session history was not found', help: 'Check the selected Agent Home and whether the original history is still available there.' },
    session_internal: { title: 'The provider could not restore this session', help: 'Check the error details before retrying. The provider reported an internal error.' },
  },
  agentOpeningPreview: 'View read-only history',
  agentOpeningDetails: 'Error details',
  agentChatStarting: 'Starting Chat — you can type while it connects.',
  agentTranscriptSyncing: 'Syncing chat history...',
  agentTranscriptPeerReceipts: (count: number) => `${count} encrypted message${count === 1 ? '' : 's'} from Codex`,
  agentTranscriptPeerBodyUnavailable: 'Codex sent an encrypted message.',
  agentTranscriptUnavailable: 'This session’s Chat history could not be loaded.',
  agentTranscriptEmpty: 'No conversation yet.',
  agentTranscriptImageGroup: count => `${count} images`,
  imageUnavailable: label => `Image unavailable: ${label}`,
  agentTranscriptWaiting: 'Agent is still working...',
  agentTranscriptMissingFinalReply: 'This turn did not produce a final reply',
  agentTranscriptInterrupted: 'Interrupted',
  agentTranscriptUsageLimit: 'Usage limit reached',
  agentTranscriptUsageLimitHelp: 'Check the account used by this Agent and its available usage or credits. Other Agents using the same account may also be affected. Follow the provider’s reset time or account instructions below before continuing.',
  agentTranscriptProcess: 'Process',
  independentTask: 'Independent',
  awaitedCommand: 'Awaited by this turn',
  scheduledTaskLabel: 'Scheduled',
  stopCurrentTurn: 'Stop current turn',
  stopSubagent: 'Stop subagent',
  stopSubagentFailed: 'Failed to stop subagent',
  backgroundTurnStopScope: 'Some commands can only be interrupted with the current turn.',
  backgroundTaskDetails: 'Background task details',
  backgroundStopRequested: 'Stop requested',
  requestBackgroundTaskStop: name => `Ask agent to stop ${name}`,
  stopBackgroundTask: name => `Stop ${name}`,
  detachedCommandActivity: count => `${count} independent background task${count === 1 ? '' : 's'} running`,
  backgroundCommandActivity: count => count ? `Waiting for ${count} background command${count === 1 ? '' : 's'}` : 'Waiting for the agent’s follow-up',
  scheduledWakeCountdownMinutes: minutes => `Resumes in ~${minutes}m`,
  scheduledWakeCountdownSoon: 'Resumes soon',
  scheduledWakeActivity: (count, countdown) => countdown
    ? (count > 1 ? `${count} scheduled · ${countdown}` : `Scheduled · ${countdown}`)
    : `${count} scheduled wake${count === 1 ? '' : 's'}`,
  scheduledTasksTruncated: (shown, total) => `Showing ${shown} of ${total} scheduled wakes`,
  agentTranscriptBackgroundWorking: 'Background run',
  agentTranscriptBackgroundRun: 'Background run',
  agentTranscriptBackgroundWorkingFor: duration => `Background run · ${duration}`,
  agentTranscriptBackgroundWorkedFor: duration => `Background run · ${duration}`,
  agentTranscriptSyncingLive: 'Syncing live response…',
  agentTranscriptWorking: 'Processing',
  agentTranscriptLastActivity: title => `Last activity: ${title}`,
  agentTranscriptThinking: 'Thinking',
  agentTranscriptRepeatedResponse: 'Earlier reply · same as final reply',
  agentTranscriptRepeatedThought: 'Thought · same text as final reply',
  agentTranscriptRunning: 'Running',
  agentTranscriptReading: 'Reading',
  agentTranscriptSearching: 'Searching',
  agentTranscriptEditing: 'Editing',
  agentTranscriptPlanActive: 'On plan',
  agentTranscriptPlanProgress: (completed, total) => `Plan ${completed}/${total}`,
  agentTranscriptFetching: 'Fetching',
  agentTranscriptUsingTool: 'Using tool',
  agentTranscriptActionRunning: title => `Running: ${title}`,
  agentTranscriptActionFailed: title => `Failed: ${title}`,
  agentTranscriptActivityJustNow: 'Activity just now',
  agentTranscriptActivityAgo: duration => `Activity ${duration} ago`,
  agentTranscriptTerminalStatusUnavailable: 'Terminal status could not be synchronized.',
  agentTranscriptRetryTerminalStatus: 'Retry',
  agentTranscriptActionGroup: counts => Array.from(counts, ([kind, count], index) => {
    const label = {
      edit: count === 1 ? 'Edited a file' : 'Edited files',
      read: count === 1 ? 'Read a file' : 'Read files',
      search: count === 1 ? 'Searched code' : `Searched code ${count} times`,
      execute: count === 1 ? 'Ran a command' : 'Ran commands',
      fetch: count === 1 ? 'Fetched a resource' : 'Fetched resources',
      tool: count === 1 ? 'Used a tool' : 'Used tools',
    }[kind]
    return index === 0 ? label : label.charAt(0).toLowerCase() + label.slice(1)
  }).join(', '),
  agentTranscriptDuration: (minutes, seconds) => [minutes && `${minutes}m`, seconds && `${seconds}s`].filter(Boolean).join(' '),
  agentTranscriptWorkingFor: duration => `Working for ${duration}`,
  agentTranscriptWorkedFor: duration => `Worked for ${duration}`,
  agentTranscriptCompactingContext: 'Compacting context',
  agentTranscriptSteerCount: count => `${count} steering ${count === 1 ? 'update' : 'updates'}`,
  agentTranscriptProcessCount: count => `${count} ${count === 1 ? 'event' : 'events'}`,
  agentTranscriptCollaborationInProgress: 'In progress',
  agentTranscriptCollaborationHeading: 'Agent activity',
  agentTranscriptCollaborationCompleted: 'Completed',
  agentTranscriptCollaborationInterrupted: 'Paused',
  agentTranscriptCollaborationFailed: 'Failed',
  agentTranscriptCollaborationPending: 'Preparing',
  agentTranscriptCollaborationClosed: 'Closed',
  agentTranscriptCollaborationActionCompleted: 'Action completed',
  agentTranscriptCollaborationPauseRequested: 'Pause requested',
  agentTranscriptCollaborationChildCount: count => `${count} ${count === 1 ? 'child' : 'children'}`,
  agentTranscriptCollaborationRecorded: 'Activity',
  agentTranscriptCollaborationStarted: 'Created',
  agentTranscriptCollaborationUpdated: 'Message sent',
  agentTranscriptCollaborationRecipient: name => `To ${name}`,
  agentTranscriptCollaborationOpenPeer: 'Open Agent',
  agentTranscriptCollaborationCancelled: 'Cancelled',
  agentTranscriptCollaborationMessageCount: count => `${count} Agent message${count === 1 ? '' : 's'}`,
  agentTranscriptCollaborationUnknown: 'Outcome unknown',
  agentTranscriptCollaborationSending: 'Sending message',
  agentTranscriptMessageExpand: 'Show full message',
  agentTranscriptMessageLoadFailed: 'Could not load the full message.',
  agentTranscriptCollaborationEarlierActivities: count => `Show ${count} earlier ${count === 1 ? 'activity' : 'activities'}`,
  agentTranscriptCollaborationEarlierEvidence: count => `Show ${count} earlier ${count === 1 ? 'record' : 'records'}`,
  agentTranscriptCopyDetails: 'Copy details',
  agentTranscriptCopiedDetails: 'Copied',
  agentTranscriptCopyAnswer: 'Copy answer',
  agentTranscriptCopiedAnswer: 'Copied answer',
  agentTranscriptFork: 'Continue in new Agent',
  agentTranscriptModelChanged: 'Model',
  agentTranscriptModelBoundaryUnavailable: 'history boundary unavailable',
  agentTranscriptForkedFromAgent: 'Continued from original Agent',
  agentTranscriptForkBoundaryUnavailable: 'Forked from original Agent · history boundary unavailable',
  agentTranscriptReviewChanges: 'Review',
  agentTranscriptReviewAndCommit: 'Commit',
  agentTranscriptReviewAndCommitPrompt: 'commit',
  agentTranscriptGitDiff: 'Git diff',
  agentTranscriptGitDiffLastCommit: 'Git diff last commit',
  agentTranscriptShowChanges: 'Show file changes',
  agentTranscriptShowMoreChanges: (count) => `Show more files · ${count} remaining`,
  agentTranscriptLoadingChanges: 'Loading exact changes…',
  agentTranscriptChangesUnavailable: 'Some exact file details could not be loaded.',
  agentTranscriptTechnicalDetails: 'Technical details',
  agentTranscriptChangeKept: 'Kept',
  agentTranscriptChangeReverted: 'Reverted',
  agentTranscriptShowMoreFiles: count => `Show ${count} more file${count === 1 ? '' : 's'}`,
  agentTranscriptJumpToTurnStart: 'Jump to turn start',
  codexGoalTitle: 'Goal',
  codexGoalEmpty: 'No active goal',
  codexGoalOpen: 'Open goal controls',
  codexGoalObjective: 'Objective',
  codexGoalStatus: 'Status',
  codexGoalTokenBudget: 'Token budget',
  codexGoalNoBudget: 'No budget',
  codexGoalUsage: (tokens, seconds) => `${tokens.toLocaleString()} tokens · ${Math.round(seconds / 60)}m`,
  codexGoalStatusLabel: status => ({
    active: 'Active',
    paused: 'Paused',
    blocked: 'Blocked',
    usageLimited: 'Usage limited',
    budgetLimited: 'Budget limited',
    complete: 'Complete',
  }[status] ?? status),
  codexGoalEdit: 'Edit',
  codexGoalStart: 'Start',
  codexGoalStop: 'Stop',
  codexGoalDelete: 'Delete',
  codexGoalSave: 'Save goal',
  codexGoalClear: 'Clear',
  codexGoalSaving: 'Saving...',
  searchProjectsOrAgents: 'Search projects, agents, or files',
  searchAll: 'All',
  searchCurrentAgents: 'Current Agents',
  searchSessionHistory: 'History',
  searchResultType: 'Result type',
  searchFileScope: 'File and folder names in mounted Projects. Use a path to narrow results. Session history can include other directories.',
  searchNoFiles: 'No matching files or folders in mounted Projects.',
  searchFilesAndFolders: 'Files and Folders',
  searchFolders: 'Folders',
  searchCodeContents: 'Search code contents',
  searchCodeContentsPlaceholder: 'Search text across project files…',
  searchMatchCase: 'Match case',
  searchWholeWord: 'Match whole word',
  searchRegex: 'Use regular expression',
  searchAllProjects: 'All projects',
  searchPathFilterPlaceholder: 'Filter path (e.g. src/)',
  searchContentMatchesSummary: (matches, files) => `${matches} matches in ${files} files`,
  searchContentEmpty: 'No matching lines found.',
  searchInvalidRegex: detail => detail ? `Invalid regular expression: ${detail}` : 'Invalid regular expression.',
  checkpointTitle: 'Turn checkpoints',
  checkpointCount: count => `${count} snapshots`,
  checkpointTurnLabel: 'Turn snapshot',
  checkpointSafetyBackup: 'Safety backup',
  checkpointFilesChanged: count => `${count} ${count === 1 ? 'file' : 'files'}`,
  checkpointUndoTurn: 'Undo turn',
  checkpointRestoreAfter: 'Restore after turn',
  checkpointConfirmUndo: 'Restore workspace to before this turn? A safety backup will be saved first.',
  checkpointConfirmRestoreAfter: 'Restore workspace to after this turn? A safety backup will be saved first.',
  checkpointConfirmButton: 'Confirm restore',
  checkpointRestoring: 'Restoring…',
  checkpointBusyHint: 'Wait for the current turn to finish before restoring.',
  checkpointRestoredSummary: (files, hasSafetyBackup) => hasSafetyBackup
    ? `Restored ${files} ${files === 1 ? 'file' : 'files'} · safety backup saved.`
    : `Restored ${files} ${files === 1 ? 'file' : 'files'}.`,
  checkpointNoDiff: 'No textual diff in this checkpoint.',
  openingDirectory: 'Opening folder…',
  searchDirectoryOpenFailed: path => `Could not open folder: ${path}. It may have moved, become inaccessible, or its Project was removed.`,
  searchWorkingDirectory: 'Working directory',
  clearSearch: 'Clear search',
  projectsAndAgents: 'Projects and agents',
  noAgentsYet: 'No agents yet.',
  noMatchingProjectsOrAgents: 'No matching projects or agents.',
  openNavigation: 'Open navigation',
  closeNavigation: 'Close navigation',
  resizeNavigation: 'Resize navigation',
  resizeAgentSidePanel: 'Resize Agent panel',
  openOptions: 'Open options',
  openSettings: 'Settings',
  agentActions: 'Agent actions',
  appearanceSystem: 'Appearance: System',
  appearanceLight: 'Appearance: Light',
  appearanceDark: 'Appearance: Dark',
  appearancePaper: 'Appearance: Paper',
  languageEnglish: 'Language: English',
  languageChinese: 'Language: 中文',
  dynamicPinning: 'Dynamic pinning',
  followUp: 'Follow up',
  markFollowUp: 'Mark',
  unmarkFollowUp: 'Unmark',
  pinAgent: 'Pin Agent',
  unpinAgent: 'Unpin Agent',
  pinProject: 'Pin project',
  unpinProject: 'Unpin project',
  copyPath: 'Copy path',
  revealInFinder: 'Reveal in Finder',
  revealInFinderFailed: 'Failed to reveal project in Finder',
  createPermanentWorktree: 'Create permanent worktree',
  worktreeCreation: {
    title: 'Create Worktree', branch: 'Branch name', source: 'Starting point', directory: 'Directory',
    create: 'Create', creating: 'Creating…', checking: 'Checking name and directory', checkout: 'Checking out files',
    register: 'Adding to Projects', minimize: 'Minimize', verifying: 'Confirming creation result', unconfirmed: 'Creation result is not yet confirmed',
    checkStatus: 'Check status', useDefault: 'Use available default name', elapsed: 'seconds elapsed',
    open: 'Open Project', created: 'Worktree created', previewFailed: 'Could not check the Worktree name',
    storageFailed: 'Could not save the operation for recovery. Creation has not started.',
  },
  permanentWorktreeCreated: 'Permanent worktree created',
  permanentWorktreeFailed: 'Failed to create permanent worktree',
  markAllAsRead: 'Mark all as read',
  renameAgent: 'Rename Agent',
  renameProject: 'Rename project',
  createBrowser: 'Create Browser',
  createIsolatedDesktop: 'Create Desktop in Docker (Experimental)',
  archiveAgent: 'Archive',
  reorderAgentFailed: 'Failed to reorder Agent',
  changesRestored: 'Not saved. Previous state restored.',
  changesUnconfirmed: 'Save not confirmed. Check again when connected.',
  reorderProjectFailed: 'Failed to reorder Project',
  markAsUnread: 'Mark as unread',
  copyWorkingDirectory: 'Copy working directory',
  copiedWorkingDirectory: 'Copied working directory',
  copyFailed: 'Copy failed',
  sharePage: 'Share current page',
  copyReadOnlyShareLink: 'Copy read-only share link',
  readOnlyShareExpires: expiresAt => `View only · Valid until ${new Date(expiresAt).toLocaleString('en-US')}`,
  copiedReadOnlyShareLink: expiresAt => `Read-only share link copied; view only, valid until ${new Date(expiresAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}`,
  scanToOpenOnPhone: 'Scan to open on phone',
  readOnlyShareLinkReady: 'Current page read-only link',
  readOnlyShareCopyFailed: 'Link ready. Copy failed; retry or select the link below to copy manually.',
  readOnlyShareCopyUncertain: 'Link ready. Copy unconfirmed; select the link below to copy manually.',
  copiedShareLink: 'Current page read-only link copied',
  shareLinkVisibility: 'View only, no changes. It expires with the countdown.',
  copyFullAccessShareLink: 'Copy full-control passphrase link',
  copiedFullAccessShareLink: 'Full-control passphrase link copied',
  rotateOwnerToken: 'Rotate full-control token',
  rotatingOwnerToken: 'Rotating full-control token',
  rotateOwnerTokenFailed: 'Could not rotate the full-control token',
  shareQrFullAccessWarning: 'This QR code contains the full-control passphrase link.',
  shareQrReadOnlyWarning: 'This QR code contains the read-only link for this page.',
  shareLinkFailed: 'Share link unavailable',
  sharedLocationUnavailable: path => `Unable to locate shared path: ${path}`,
  sharedFileFallback: path => `The shared file is unavailable. Opened its folder: ${path || '.'}`,
  shareLinkExpired: 'Expired',
  refreshShareLink: 'Refresh',
  brandStoryOrigin: 'Farming Code began with a simple idea: when several coding agents work at once, people should not have to bounce between terminals, editors, and browser tabs.',
  brandStoryPurpose: 'It brings conversations, terminals, project files, and progress into one calm workspace, so attention stays on what matters.',
  brandGithub: 'GitHub',
  brandStarSupport: 'Support Farming',
  brandStarAction: 'Star Farming on GitHub',
  brandStarring: 'Starring on GitHub…',
  brandFlowerReplay: 'Replay animation',
  brandStarOpenGithub: 'Open the Farming repository on GitHub',
  renameInstance: 'Rename instance',
  instanceNameTitle: 'Rename Farming instance',
  instanceNameDescription: 'This name appears in the sidebar and browser tab for this Farming machine.',
  instanceNamePlaceholder: 'Machine name',
  instanceNameSaveFailed: 'Could not save the instance name.',
  mobileShareTitle: 'Share page',
  mobileForwardTitle: 'Send this page',
  mobileForwardHint: 'Copy the link to send the current view to someone else.',
  mobileShareCopyAction: 'Copy link',
  mobileShareCopied: 'Copied',
  mobileInstallTitle: 'Add to Home Screen',
  mobileInstallChromeHint: 'Make sure this page is open in your system browser or Chrome.',
  mobileInstallShareStep: 'Tap Share in the browser toolbar.',
  mobileInstallMoreStep: 'If it is hidden, tap •••, then Share.',
  mobileInstallAddStep: 'Choose “Add to Home Screen”.',
  mobileInstallOpenStep: 'Open Farming from its Home Screen icon next time.',
  mobileShareInstalled: 'Farming is already open as a Home Screen app.',
  forkSameWorktree: 'Continue in new Agent',
  handoffAgent: 'Hand off to new Agent',
  handoffFrom: name => `From: ${name}`,
  handoffContext: 'Handoff context',
  handoffReadFirst: 'The new Agent reads the source conversation, then waits for your instructions.',
  handoffWorkspace: 'Workspace (same as source):',
  agentRuntimeLabel: name => `${name} runtime`,
  handoffDescription: 'Choose an Agent and Home. It will read the source conversation, explain its understanding, and wait for your instructions.',
  handoffSourceUnavailable: 'Handoff requires a confirmed conversation.',
  handoffHomeUnavailable: 'Handoff requires a confirmed Agent Home.',
  handoffFailed: 'Could not confirm the handoff. Retry with the same selection to check its outcome.',
  handingOff: 'Handing off…',
  forkNewWorktree: 'Continue in new worktree',
  newWorktreeFork: 'Continued in a separate worktree',
  scheduledTask: 'Scheduled task',
  archiveAgentQuestion: 'Archive Agent?',
  openSession: 'Open Session',
  pinChat: 'Pin chat',
  unpinChat: 'Unpin chat',
  archiveChat: 'Archive',
  archivedChat: 'Archived chat',
  viewArchivedChat: 'View',
  undoArchiveChat: 'Undo',
  undoArchiveTimedOut: 'Undo timed out. Current session state is being refreshed.',
  archiveChats: 'Archive all chats',
  archiveProject: 'Archive Project',
  removeProject: 'Remove Project',
  removeProjectQuestion: name => `Remove ${name}?`,
  removeProjectDescription: 'Farming will release these Project resources before removing it from the sidebar.',
  removeProjectAgents: count => `${count} Agent${count === 1 ? '' : 's'} will be archived`,
  removeProjectSessions: count => `${count} Session${count === 1 ? '' : 's'} will be archived`,
  removeProjectFiles: count => `${count} file tab${count === 1 ? '' : 's'} will be closed`,
  removeProjectUnsavedChanges: 'Unsaved file changes will remain available in the recently closed tab history.',
  archiveAndRemoveProject: 'Archive and Remove',
  removingProject: 'Removing…',
  removeProjectInventoryUnavailable: 'Wait for the Project Agent list to finish loading before removing it.',
  removeProjectArchiveAgentsFailed: 'Could not archive every Agent. The Project was not removed; retry uses the remaining resources.',
  removeProjectArchiveSessionsFailed: 'Could not archive every Session. File tabs stayed open and the Project was not removed.',
  removeProjectCloseFilesFailed: 'Could not close every file tab. The Project was not removed.',
  removeProjectFailed: 'Could not remove the Project after releasing its resources.',
  deleteWorktree: 'Permanently Delete Worktree',
  deleteWorktreeQuestion: 'Permanently delete worktree?',
  deleteWorktreeDescription: 'This permanently deletes the worktree and all of its files.',
  forceDelete: 'Permanently Delete',
  cancel: 'Cancel',
  retry: 'Retry',
  reconnect: 'Reconnect',
  save: 'Save',
  saving: 'Saving…',
  deleting: 'Deleting…',
  acknowledgeUnprovenAcpExit: 'Confirm Exit and Archive',
  acknowledgeUnprovenAcpExitDescription: title => `Farming cannot prove that ${title}'s legacy ACP process exited during the upgrade. Continue only after verifying it has exited at the operating-system level. This archives Farming metadata and does not stop an unknown process.`,
  permissionModeLabel: (_value, fallback) => fallback,
  permissionModeDescription: (_value, fallback) => fallback,
  acpModeLabel: (value, fallback) => ({
    'read-only': 'Read-only',
    agent: 'Workspace',
    'agent-full-access': 'Full access',
    auto: 'Auto',
    default: 'Manual',
    acceptEdits: 'Accept edits',
    agent_decides: 'Accept edits',
    plan: 'Plan',
    dontAsk: "Don't ask",
    bypassPermissions: 'Full access',
    build: 'Build',
  }[value] ?? fallback),
  acpModeDescription: (value, fallback) => ({
    'read-only': 'Read and analyze by default. File writes and commands that need more access require approval. Network access is off.',
    agent: 'Read and write inside this workspace and run sandboxed commands. Network and out-of-workspace access require approval.',
    'agent-full-access': 'Access files outside this workspace and use the network without approval prompts. Use only in a trusted environment.',
    auto: 'Use the model classifier to approve or deny permission requests.',
    default: 'Prompt before operations that require approval.',
    acceptEdits: 'Approve file edits automatically; ask about other operations that need permission.',
    agent_decides: 'Approve file edits automatically; interactive command approvals require Terminal.',
    plan: 'Plan and inspect without modifying files.',
    dontAsk: 'Do not show permission prompts; deny operations that were not already allowed.',
    bypassPermissions: 'Bypass permission checks. Use only in a trusted environment.',
    build: 'Run tools according to the permissions configured for this Agent.',
  }[value] ?? fallback),
  reasoningOptionLabel: (_value, fallback) => fallback,
  serviceTierLabel: (_value, fallback) => fallback,
  serviceTierDescription: (_value, fallback) => fallback,
  messageMode: 'Message',
  goalMode: 'Goal',
  goal: {
    status: { active: 'active', paused: 'paused', blocked: 'blocked', waiting: 'awaiting review', complete: 'complete', cancelled: 'cancelled',
      limited: 'limited', budgetLimited: 'budget limit', usageLimited: 'usage limit' },
    edit: 'Edit goal', pause: 'Pause', resume: 'Resume', clear: 'Cancel goal', complete: 'Mark complete',
    keep: 'Keep goal', confirm: 'Remove this goal? The conversation will be kept. Work already in progress may continue.',
    clearPrompt: 'Remove this goal and stop its turn if it is still running? The conversation will be kept.',
    saveResume: 'Save and resume', pauseSave: 'Pause and save', usage: 'Tokens used', budget: 'Token budget', elapsed: 'Time used',
    timeUnits: ['h', 'm', 's'],
    turns: 'Turns',
    autopilot: 'Uses the current Autopilot mode. Pause stops the goal’s turn. Resume resends the objective. Your permission settings stay unchanged.',
    persistent: 'The agent saves the goal. If the command cannot start a turn, Farming sends one work request. Editing or pausing stops that request.',
    command: 'Uses the agent’s /goal command. Pause stops its foreground turn. Resume sends the goal again. Review the result to confirm completion.',
    native: 'Pausing stops future goal turns. Use Stop in Chat to interrupt the current turn.',
    restart: 'Pause clears the agent’s goal and saves the text in Farming. Resume sets it again and may reset progress.',
    prompt: 'Farming sends one request per attempt. Review the result, then continue or mark the goal complete.',
    readOnly: 'This agent only reports goal status.',
    changed: 'The goal changed elsewhere. Review the latest version before continuing.',
    unavailable: 'Goal controls are unavailable. Check the session and try again.',
    uncertain: 'Could not confirm this change. Check the current goal before trying again.',
    exists: 'A goal is already set. Open it above to edit or cancel it.',
    context: 'Farming will track this goal. Attachments and references are included in the first turn.',
    required: 'Describe the goal to continue.',
    limit: length => `Enter a goal of up to ${length.toLocaleString()} characters.`,
  },
  planMode: 'Plan',
  askFollowUpChanges: 'Ask for follow-up changes',
  signIn: {
    title: name => `Sign in to ${name}`,
    authenticate: 'Authenticate',
    pending: 'Signing in…',
    credentials: 'Get credentials',
    configure: vars => `Set ${vars || 'the requested environment variables'} and restart the Agent.`,
    deviceAction: 'Get code',
    browserAction: 'Open on host',
    useKey: 'Use host key',
    keyMissing: 'Not configured',
    terminal: 'Sign in',
    waiting: 'Waiting for sign-in',
    starting: 'Starting sign-in…',
    input: 'Terminal sign-in input',
    send: 'Send',
    sendFailed: 'Failed to send terminal input',
  },
  shellCommandPlaceholder: 'Type a shell command',
  describeAgentGoal: 'Describe the goal for this agent',
  describePlanFirst: 'Describe what should be planned first',
  openAgentTerminalFirst: 'Open an agent terminal first',
  queuedMessages: count => `${count} queued messages`,
  sendQueuedMessage: 'Send next',
  steerQueuedMessage: 'Steer',
  discardQueuedMessage: 'Discard queued message',
  discardUnconfirmedMessage: 'Discard unconfirmed message',
  editQueuedMessage: 'Remove from queue and edit',
  messageAwaitingAcceptance: 'Waiting for Agent',
  messageNotAccepted: 'Not accepted',
  messageQueuedForDelivery: 'Queued for delivery',
  messageOutcomeUnknown: 'Delivery outcome unknown',
  messageOutcomeUnconfirmed: 'Still unconfirmed',
  checkSubmission: 'Check status',
  submissionQueueFull: 'Message queue is full. Resolve pending messages before sending more.',
  addContext: 'Add context',
  attachFile: 'Attach file',
  fileContext: 'File context',
  acpSignOut: 'Sign out',
  acpSigningOut: 'Signing out…',
  acpSignOutDescription: 'Sign out of this ACP Agent',
  setObjective: 'Set objective',
  planFirst: 'Plan first',
  clearComposerMode: 'Clear composer mode',
  agentPermissionMode: 'Agent permission mode',
  permissionsPrompt: 'Launch permission profile',
  permissionProfileSavedForNextLaunch: 'Saved for new agents. Running sessions keep the permissions they launched with.',
  permissionProfileRestarting: 'Switching agent permissions…',
  runtimeSwitchIdentityUnavailable: 'Chat/Terminal switching is unavailable until this conversation has a verified resumable session.',
  runtimeSwitchPending: 'A switch is in progress. Please wait.',
  runtimeSwitchActiveTurn: 'Wait for this turn to finish before switching.',
  runtimeSwitchUnconfirmed: 'Switching requires a verified resumable session.',
  runtimeModeRestarting: 'Restarting Agent…',
  terminalProfileApplying: 'Applying model to Codex Terminal…',
  terminalProfileApplied: 'Codex Terminal model updated.',
  terminalProfileFailed: message => `Codex Terminal model was not changed: ${message}`,
  configurationDeferred: 'Model change will apply after the current turn finishes.',
  permissionDeferred: 'Permission change will apply after the current turn finishes.',
  sessionSettingsDeferred: 'Session setting changes will apply after the current turn finishes.',
  agentRestartTimedOut: 'Agent restart timed out. The previous Agent remains available; try switching again.',
  permissionRestartHint: 'The running agent restarts to apply these permissions. If it has no resumable session id yet, a fresh session starts.',
  modelAndReasoning: 'Model and reasoning',
  reasoning: 'Reasoning',
  speed: 'Speed',
  startDictation: 'Start dictation',
  stopDictation: 'Stop dictation',
  speechUnsupported: 'Speech recognition is not supported in this browser',
  mobileDictationHint: 'Use the microphone key on the iOS keyboard to dictate.',
  submissionPhases: { received: 'Confirming receipt…', queued: 'Queued…', preparing: 'Preparing…', 'waiting-turn': 'Waiting for the current turn…', dispatching: 'Submitting…', submitted: 'Submitted', failed: 'Not sent', unknown: 'Checking submission…' },
  sendingMessage: 'Sending message…',
  sendMessage: 'Send message',
  interruptAgent: 'Interrupt agent',
  startOrSelectAgent: 'Start or select an agent',
  startOrSelectAgentDescription: 'Projects live on the left. Open any agent terminal without closing the rest of the workspace.',
  emptyWorkspaceWelcome: 'Welcome to Farming',
  emptyWorkspaceWelcomeDescription: 'Continue earlier work, or start a new Agent.',
  emptyWorkspaceContinue: 'Continue earlier work',
  emptyWorkspaceContinueDescription: 'Resume Codex, Claude, and other Agent sessions from History.',
  emptyWorkspaceNewAgentDescription: 'Start a new coding task in the current project.',
  plugins: 'Plugins',
  emptyWorkspacePluginsDescription: 'Manage capabilities available to Farming and Agents.',
  emptyWorkspaceKanbanDescription: 'Track Agent tasks and review progress.',
  emptyWorkspaceSearchDescription: 'Find projects, Agents, and history.',
  emptyWorkspaceShareDescription: 'Open Farming on your phone or another device.',
  emptyWorkspaceFocus: 'Focus mode',
  emptyWorkspaceFocusDescription: 'Hide distractions and focus on the current task.',
  emptyWorkspaceCollapseDescription: 'Give the workspace more room.',
  historySummary: (_workspaces, _projects, archived, sessions) => `${archived + sessions} history agents`,
  searchHistory: 'Search history',
  noHistoryYet: 'No history yet',
  noHistoryDescription: 'Agents moved off the main page will appear here.',
  historyAgents: 'History Agents',
  historyPagination: 'History pages',
  historyPageStatus: (page, totalPages, totalItems, hasMore) => `${page} / ${totalPages}${hasMore ? '+' : ''} · ${totalItems} loaded`,
  historyProviderSessionTotal: total => `${total} provider sessions found`,
  previousPage: 'Previous page',
  nextPage: 'Next page',
  agentSessions: 'Agent Sessions',
  recentWorkspaces: 'Recent Workspaces',
  agentsSessionsSummary: (agents, sessions) => `${agents} agents · ${sessions} sessions`,
  projectAgentsSummary: (agents, unread, running) => [
    `${agents} Agent${agents === 1 ? '' : 's'}`,
    `${unread} unread`,
    `${running} running`,
  ].join(' · '),
  restore: 'Restore',
  continueRun: 'Continue',
  open: 'Open',
  openOnMainPage: 'Open on main page',
  archived: 'Archived',
  pinned: 'Pinned',
  unread: 'Unread',
  browserTabUnread: count => `${count} unread`,
  showMore: 'Show more',
  showMoreAgents: count => `Show ${count} more Agent${count === 1 ? '' : 's'}`,
  showMoreAgentSessions: count => `Show ${count} more Agent session${count === 1 ? '' : 's'}`,
  showLess: 'Show less',
  historyExpandProjects: 'More',
  historyCollapseProjects: 'Less',
  historyOtherDirectories: count => `Other directories (${count})`,
  historySyncingSessions: 'Syncing sessions…',
  historySessionLabel: 'History',
  showAgents: 'Show agents',
  hideAgents: 'Hide agents',
  latest: 'Latest',
  upgrade: 'UPGRADE',
  updating: 'UPDATING',
  retryUpdate: 'RETRY',
  checkForUpdates: 'Check for updates',
  updateFailed: 'Update failed',
  upgradeToVersion: version => version ? `Upgrade to ${version}` : 'Upgrade Farming Code',
  sessionFallbackTitle: providerName => `${providerName || 'Agent'} session`,
  resumeSessionAria: title => `Resume ${title}`,
  resultsCount: count => `${count} results`,
  noMatchingAgents: 'No matching agents',
  noMatchingSearchResults: 'No matching projects, agents, sessions, or files',
  fileSearchUnavailable: count => `File and folder search unavailable in ${count} ${count === 1 ? 'project' : 'projects'}.`,
  fileSearchIncomplete: 'Only part of the file and folder results may be shown. Narrow your search for more precise results.',
  searchQueryTooLong: 'Search queries must be 4,096 characters or fewer.',
  searchFileOpenFailed: path => `Unable to open ${path}. The file may have moved or is no longer accessible.`,
  openingFile: 'Opening file…',
  searchHint: 'Search by Agent title, session title, project, or file path.',
  searchEmptyTitle: 'Start a search',
  searchEmptyDescription: 'Type an Agent title, session title, Project name, or file path.',
  agents: 'Agents',
  files: 'Files',
  mainRepository: 'Main repository',
  reviewUntracked: 'Review untracked',
  loadMoreChanges: 'Load more',
  submoduleVersionChange: 'Submodule version change',
  partialChanges: 'Partial',
  partialChangesDescription: 'The sidebar display limit was reached. Open Review to inspect this repository’s selected change category.',
  repositoryUnavailable: 'Unavailable',
  repositoryUninitialized: 'Not initialized',
  historyRepository: 'History repository',
  submodule: 'Submodule',
  submoduleUninitialized: 'Submodule · Not initialized',
  stagedChanges: 'Staged',
  unstagedChanges: 'Unstaged',
  stagedAndUnstagedChanges: 'Staged + unstaged',
  changes: 'Changes',
  changedFiles: 'Changed files',
  trackedChanges: 'Tracked',
  untrackedChanges: 'Untracked',
  reviewChanges: 'Review',
  refreshChanges: 'Refresh changes',
  worktrees: 'Worktrees',
  showWorktrees: 'Show repository worktrees',
  worktreeCurrent: 'current',
  worktreeMain: 'main',
  worktreeDetached: 'detached',
  worktreeLocked: 'locked',
  worktreePrunable: 'prunable',
  worktreeLoadFailed: 'Unable to load repository worktrees',
  branches: 'Branches',
  branchLoadFailed: 'Unable to load local branches',
  branchSwitching: 'Switching branch…',
  branchSwitchSucceeded: branch => `Switched to ${branch}`,
  branchSwitchFailed: 'Unable to switch branch',
  branchSwitchUncertain: 'The switch result is uncertain. Refresh and inspect the Git state before trying again.',
  branchStateChanged: 'The current branch or commit changed. Review the refreshed branch list before trying again.',
  branchCheckedOutElsewhere: workspace => `Checked out in ${workspace}`,
  branchInventoryTruncated: 'Only the first 200 local branches are shown.',
  branchBlockedNotMainWorktree: 'Branches can only be switched from the repository main worktree.',
  branchBlockedDirtyWorktree: count => `${count} uncommitted or untracked ${count === 1 ? 'change' : 'changes'} must be handled first.`,
  branchBlockedDirtyEditors: 'Save or discard unsaved editor changes before switching branches.',
  branchBlockedActiveAgents: 'Wait for active Agents to finish. Idle sessions can stay open; refresh if an Agent just became idle.',
  branchBlockedPendingStarts: 'Wait for pending Agent starts to finish before switching branches.',
  branchBlockedNoSwitchableBranch: 'No other available local branch can be switched to.',
  gitHistory: 'History',
  gitHistoryEmpty: 'No commits yet',
  gitHistoryNotRepository: 'This project is not a Git repository',
  gitHistoryLoadMore: 'Load more',
  gitHistoryView: 'History view',
  gitHistoryCurrentScope: 'Current',
  gitHistoryAllScope: 'All',
  gitHistoryCurrentBranch: 'Current branch',
  gitHistoryAllBranches: 'All branches',
  gitHistoryCommitMessage: 'Message',
  gitHistoryParent: 'Compare with parent',
  gitHistoryRootCommit: 'Root commit',
  gitHistoryReviewCommit: 'Review commit',
  gitHistoryCommitChanges: count => `${count} file${count === 1 ? '' : 's'} changed`,
  gitHistoryNoChanges: 'No file changes',
  gitHistoryChangesTruncated: 'More changed files were omitted',
  searchOrPathLine: 'Search or path:line',
  searchFilesOrJump: 'Search files or jump to path line',
  closeFileSearch: 'Close file search',
  visibleFileDirectory: 'Directory of visible files',
  searchInDirectory: 'Search in',
  searchThisDirectory: 'Search this directory',
  openEditors: 'OPEN EDITORS',
  loading: 'Loading...',
  slashCatalogUnavailable: 'Skills are temporarily unavailable.',
  currentInfoLoadFailed: 'Failed to load current information.',
  searching: 'Searching...',
  noMatches: 'No matches',
  searchIgnoredFolders: 'Also search ignored folders',
  searchIncomplete: timeoutMs => `Search stopped early. Current timeout: ${Math.round(timeoutMs / 1000)}s.`,
  terminalSearchPlaceholder: 'Find in terminal',
  terminalSearchPrevious: 'Previous match',
  terminalSearchNext: 'Next match',
  terminalSearchClose: 'Close terminal search',
  terminalSearchCaseSensitive: 'Match case',
  terminalSearchWholeWord: 'Match whole word',
  terminalSearchRegex: 'Use regular expression',
  terminalSearchNoResults: 'No results',
  terminalSearchResults: (current, total) => `${current}/${total}`,
  terminalRecoveryRequesting: 'Loading terminal state…',
  terminalRecoveryInstalling: 'Terminal state received. Restoring screen…',
  terminalRecoveryRetrying: delaySeconds => `Terminal state unavailable. Retrying in ${delaySeconds}s…`,
  terminalRecoveryElapsed: seconds => `Waiting ${seconds}s`,
  terminalRecoveryAttempt: attempt => `Attempt ${attempt}`,
  resumeAgent: 'Resume',
  resumeStoppedTitle: 'Resume from history',
  resumeStoppedDescription: 'Choose the conversation to resume. The stopped Agent’s session identity was not confirmed.',
  resumeStoppedEmpty: 'No matching conversations found in this Agent Home and workspace.',
  resumeStoppedLoadFailed: 'Could not load session history. Try again.',
  resumeStoppedIncomplete: 'More history is available. Load more to find other matching conversations.',
  resumeStoppedLoadMore: 'Load more',
  terminalStopped: 'Agent stopped. Terminal is read-only.',
  terminalSessionUnavailable: 'Terminal session unavailable',
  acpPermissionAllow: 'Allow',
  acpPermissionTitle: 'Agent needs permission',
  acpPermissionTool: 'Requested tool',
  file: 'File',
  folder: 'Folder',
  go: 'Go',
  moreMatchesOmitted: 'More matches omitted',
  containsUncommittedChanges: 'Contains uncommitted changes',
  changedOnDisk: 'Changed on disk',
  symbolicLink: 'Symbolic link',
  symbolicLinkTarget: target => `Symbolic link → ${target}`,
  externalSymbolicLinkReadOnly: 'Read-only: link target is outside the current project',
  externalFileReadOnly: 'Read-only: file is outside the current project',
  shareViewReadOnly: 'Read-only: opened in read-only share view',
  fileReadOnly: 'Read-only',
  largeFileReadOnly: 'This large file is shown completely in read-only mode.',
  largeFileTruncated: 'Only the beginning of this large file is shown. Editing is disabled.',
  htmlPreviewTooLarge: 'HTML preview supports files up to 128 MiB. Switch to source to view the beginning.',
  htmlPreviewFailed: 'Could not load the complete HTML preview. Reopen the file if it changed.',
  unsavedChanges: 'Unsaved changes',
  gitStatus: status => `Git status: ${status}`,
  renameEntry: name => `Rename ${name}`,
  fileActions: name => `File actions for ${name}`,
  newFile: 'New File',
  newFolder: 'New Folder',
  refreshFiles: 'Refresh files',
  refreshingFiles: 'Refreshing files…',
  filesRefreshed: 'Files refreshed',
  filesRefreshFailed: 'Files refresh failed',
  spreadsheetLoading: 'Loading spreadsheet…',
  blend: {
    preview: '3D preview · Approximate materials', loading: 'Loading model…',
    failed: 'Unable to load the model. Refresh the file if it changed.',
    large: 'This scene exceeds the interactive preview limit. Open it in Blender to view the full scene.',
    unsupported: 'No readable geometry. Interactive preview supports Blender 5 meshes and hair curves.',
    webgl: '3D preview requires WebGL 2.', curves: 'Curves', wire: 'Wireframe', full: 'Full scene', reset: 'Reset view',
  },
  videoPlaybackFailed: 'Could not play this video. The file may have changed or the browser may not support its encoding.',
  videoExpand: 'Enlarge video',
  videoRestore: 'Return to small player',
  videoOpenFile: 'Open video in Files',
  videoUnavailable: label => `Video unavailable: ${label}`,
  audioPlaybackFailed: 'Could not play this audio. The file may have changed or the browser may not support its encoding.',
  audioFormat: format => format ? `${format} audio` : 'Audio',
  audioPlay: 'Play',
  audioPause: 'Pause',
  audioSeek: 'Playback position',
  saveAudioCopy: 'Save a copy…',
  audioUnavailable: label => `Audio unavailable: ${label}`,
  spreadsheetSheet: 'Sheet',
  spreadsheetFind: 'Find',
  spreadsheetFindPlaceholder: 'Find in sheet',
  spreadsheetNoMatch: 'No matching cell',
  spreadsheetAddress: 'Cell address',
  spreadsheetCopy: 'Copy selection',
  spreadsheetCopied: 'Copied',
  spreadsheetCopyFailed: 'Could not copy. Try again or select and copy the text below.',
  spreadsheetQuoteTooLarge: 'Select a smaller range to quote (up to 200 cells and 5,600 characters).',
  spreadsheetQuoteUnavailable: 'The file version is unavailable. Refresh before quoting.',
  spreadsheetRowsColumns: (rows, columns) => `${rows.toLocaleString()} rows × ${columns.toLocaleString()} columns`,
  spreadsheetFormulaNoCache: 'Formula has no cached result',
  spreadsheetMissingFormulaCaches: count => `${count.toLocaleString()} formula cell${count === 1 ? '' : 's'} have no cached result.`,
  spreadsheetHiddenContent: 'The workbook contains hidden sheets, rows, or columns.',
  spreadsheetHidden: 'hidden',
  spreadsheetParseFailed: 'Spreadsheet preview unavailable',
  refresh: 'Refresh',
  rename: 'Rename',
  copyRelativePath: 'Copy Relative Path',
  copyAbsolutePath: 'Copy Absolute Path',
  copyShareUrl: 'Copy Share URL',
  delete: 'Delete',
  deleteFolderContents: path => `Delete folder and all contents: ${path || ''}`,
  deleteFile: path => `Delete file: ${path || ''}`,
  saveFile: 'Save file',
  savingFile: 'Saving file',
  reloadFile: 'Reload file',
  overwriteChangedFile: 'Overwrite changed file',
  openFileDiff: 'Open File Diff',
  openFileDiffFor: path => `Open diff for ${path}`,
  closeDiff: 'Close diff',
  diffNavigation: 'Change navigation',
  previousDiffChange: 'Previous change',
  nextDiffChange: 'Next change',
  openFilePreview: 'Open preview',
  showFileSource: 'Show source',
  enableWordWrap: 'Enable word wrap',
  disableWordWrap: 'Disable word wrap',
  openMarkdownPreview: 'Open Markdown preview',
  showMarkdownSource: 'Show Markdown source',
  openMarkdownSplitPreview: 'Open Markdown preview to side',
  closeMarkdownSplitPreview: 'Close Markdown side preview',
  useWideMarkdownLayout: 'Use wide Markdown layout',
  useReadableMarkdownWidth: 'Use readable Markdown width',
  markdownPreviewFor: path => `Markdown preview for ${path}`,
  markdownFrontMatter: 'Front matter',
  markdownHeadingAnchor: 'Link to heading',
  markdownOutline: 'Document outline',
  markdownCloseOutline: 'Close document outline',
  markdownBackToTitle: title => `Back to top, ${title}`,
  markdownOpenOutline: title => `Show outline for ${title}`,
  markdownToggleHeading: (name, expanded) => `${expanded ? 'Collapse' : 'Expand'} ${name}`,
  mermaidDiagram: 'Mermaid diagram',
  mermaidDiagramControls: 'Mermaid diagram controls',
  mermaidGenerating: 'Generating diagram…',
  mermaidIncomplete: 'Diagram incomplete',
  mermaidRetry: 'Retry',
  mermaidErrorDetails: 'Details and source',
  mermaidRendering: 'Rendering diagram...',
  mermaidRenderFailed: 'Unable to render Mermaid diagram',
  mermaidLoadFailed: 'Diagram component could not be loaded. Reload the page to recover; running agents will continue.',
  reloadPage: 'Reload page',
  fileEditorLoadFailed: 'The editor could not be loaded. Your draft is kept here. Reload the page to recover; running agents will continue.',
  mermaidZoomIn: 'Zoom in',
  mermaidZoomOut: 'Zoom out',
  mermaidPanMode: 'Toggle pan mode',
  mermaidEnterFullscreen: 'Open fullscreen diagram',
  mermaidExitFullscreen: 'Close fullscreen diagram',
  mermaidResetView: 'Reset view',
  mermaidActualSize: 'Actual size (100%)',
  mermaidFitView: 'Fit diagram to view',
  mermaidFit: 'Fit',
  codeBlockCopy: 'Copy code',
  codeBlockCopying: 'Copying…',
  codeBlockCopied: 'Copied',
  codeBlockCopiedCurrent: 'Copied current content',
  codeBlockCopyFailed: 'Copy failed. Try again',
  codeBlockCopyUncertain: 'Copy unconfirmed. Try again',
  mermaidCopySource: 'Copy Mermaid source',
  mermaidCopiedSource: 'Copied Mermaid source',
  fileDiff: 'File Diff',
  diffInline: 'Inline diff',
  diffSideBySide: 'Side-by-side diff',
  loadingDiff: 'Loading diff...',
  noFileDiff: 'No file changes.',
  diffUnavailable: 'Diff content is unavailable for this file.',
  binaryDiffUnavailable: 'Binary file diff is unavailable.',
  diffTooLarge: 'Diff is too large to display.',
  deletedFileDiffOnly: 'This deleted file is only available as a diff.',
  showGitBlame: 'Show git blame',
  hideGitBlame: 'Hide git blame',
  gitBlameAnnotations: 'Git blame annotations',
  gitBlameDetails: 'Git blame details',
  filePath: 'File path',
  editorFor: path => `Editor for ${path}`,
  revealInExplorer: path => `Reveal ${path} in Explorer`,
  previewFor: path => `Preview for ${path}`,
  author: 'Author',
  commit: 'Commit',
  date: 'Date',
  line: 'Line',
  unknown: 'Unknown',
  uncommitted: 'Uncommitted',
  closeBlameDetails: 'Close blame details',
  cut: 'Cut',
  copy: 'Copy',
  paste: 'Paste',
  selectAll: 'Select All',
  annotateWithBlame: 'Annotate with Blame',
  checkingBlameCapability: 'Checking Blame availability...',
  retryBlameCapability: 'Blame check failed — retry',
  hideBlame: 'Hide Blame',
  openLineChangesWithPreviousRevision: 'Open Line Changes with Previous Revision',
  openLineChangesWithWorkingFile: 'Open Line Changes with Working File',
  goToDefinition: 'Go to Definition',
  findReferences: 'Find References',
  goToImplementation: 'Go to Implementation',
  callHierarchy: 'Call Hierarchy',
  typeHierarchy: 'Type Hierarchy',
  documentSymbols: 'Document Symbols',
  workspaceSymbols: 'Workspace Symbols',
  incomingCalls: 'Incoming Calls',
  outgoingCalls: 'Outgoing Calls',
  supertypes: 'Supertypes',
  subtypes: 'Subtypes',
  languageServerSavedFilesOnly: 'Language features use the last saved file.',
  languageServerUnavailable: 'Language Server is unavailable.',
  languageServerNoResults: 'No results.',
  languageServerSearchPrompt: 'Enter a symbol name to search this project.',
  languageServerResultsTruncated: limit => `Showing the first ${limit} results. Refine the search to see more.`,
  hierarchyRoot: 'Root',
  hierarchyNoChildren: 'No related items.',
  hierarchyLoadingChildren: 'Loading related items...',
  expandHierarchyNode: name => `Expand ${name}`,
  collapseHierarchyNode: name => `Collapse ${name}`,
  languageServerSearchSymbols: 'Search workspace symbols',
  languageServerFeatureUnavailable: 'VS Code does not provide this language feature for the selected file.',
  resizeLanguageServerPanel: 'Resize Language Server results',
  lineChanges: 'Line changes',
  loadingLineChanges: 'Loading line changes...',
  noLineChanges: 'No line changes for this line.',
  closeLineChanges: 'Close line changes',
  close: 'Close',
  sessionNoticeDismissFailed: 'Could not close this notice. Try again.',
  closeFile: path => `Close ${path}`,
  closeOthers: 'Close Others',
  closeToRight: 'Close to the Right',
  closeSaved: 'Close Saved',
  closeAll: 'Close All',
  saveBeforeCloseTitle: nameOrCount => `Save changes to ${nameOrCount}?`,
  saveBeforeCloseDescription: 'If you do not save, your changes will be lost.',
  dontSave: "Don't Save",
  loadingBlame: 'Loading blame...',
  blameUnsavedChanges: 'Save or undo changes to refresh blame.',
  blameDiffChanged: 'The file changed. Reopen File Diff to refresh blame.',
  blameFileChanged: 'The file changed on disk. Reload the file to refresh blame.',
  notGitRepository: 'Not a git repository.',
  noCommittedLines: 'No committed lines.',
  cursorPosition: (line, column) => `Ln ${line}, Col ${column}`,
  editorErrorCount: count => `${count} ${count === 1 ? 'error' : 'errors'}`,
  editorWarningCount: count => `${count} ${count === 1 ? 'warning' : 'warnings'}`,
  startMainAgent: 'Start Main Agent',
  startNewAgent: 'Start New Agent',
  loadingAgents: 'Loading agents...',
  agentListUnavailable: 'Agent list unavailable.',
  noSupportedAgentsFound: 'No supported agents found.',
  resumePreviousMainAgent: 'Resume previous Main Agent',
  codingAgents: 'coding agents',
  otherAgents: 'Shell',
  workspace: 'Workspace:',
  workspaceRequired: 'Enter a workspace path or choose a folder.',
  workspacePathPlaceholder: '/path/to/workspace',
  chooseWorkspaceDirectory: 'Choose workspace folder',
  workspaceDirectoryBrowserFailed: 'Couldn’t read this directory.',
  workspaceDirectoryBrowserHostHint: 'Browse folders on the Farming host.',
  workspaceDirectoryBrowserGo: 'Go to directory',
  workspaceDirectoryBrowserParent: 'Parent directory',
  workspaceDirectoryBrowserEmpty: 'No subdirectories.',
  workspaceDirectoryBrowserTruncated: 'Only the first 500 folders are shown. Enter a more specific path to continue.',
  workspaceDirectoryBrowserSelect: 'Select this folder',
  workspaceMissingTitle: 'Create this workspace?',
  workspaceMissingDescription: 'This directory does not exist yet. Farming can create it and start the Agent there.',
  workspaceCreateAndStart: 'Create & Start',
  workspaceCreating: 'Creating...',
  workspaceCreateFailedTitle: 'Couldn’t create workspace',
  workspaceCreateForbiddenDescription: 'Farming does not have permission to create this directory. Choose another location or update the parent directory permissions.',
  workspaceCreateFailedDescription: 'Farming couldn’t create this directory. Check the path and try again.',
  returnToWorkspace: 'Change Path',
  recentWorkspacesLower: 'recent workspaces',
  starting: 'Starting…',
  start: 'Start',
  back: 'Back',
  backToAgent: 'Back to Agent',
  showAgentSidePanel: 'Show Agent beside resource',
  hideAgentSidePanel: 'Hide Agent beside resource',
  goBack: 'Go Back',
  goForward: 'Go Forward',
  backendConnecting: 'Loading...',
  backendActionPending: 'Still reconnecting. This action was not sent.',
  backendConnectionLost: 'Connection interrupted. Reconnecting...',
  backendConnectionUnavailable: 'Connection unavailable. Check your connection and reload to try again.',
  backendBusinessRecovering: 'Syncing workspace state...',
  backendBusinessUnavailable: 'Workspace state is not available yet. Waiting for an update...',
}

const ZH_COPY: CodeCopy = {
  userInitiatedMessage: '由用户发起',
  newAgent: '新建 Agent',
  search: '搜索',
  history: '历史',
  kanban: '看板',
  codex: 'Farming Code',
  expandSidebar: '展开侧边栏',
  collapseSidebar: '收起侧边栏',
  pinSidebar: '窄窗口中保持侧边栏可见',
  unpinSidebar: '允许侧边栏在窄窗口中隐藏',
  enterFocusMode: '进入沉浸模式',
  exitFocusMode: '退出沉浸模式',
  appModeOpen: '应用模式与全屏',
  appModeTitle: '隐藏浏览器控制',
  appModeDescription: '浏览器支持时可安装为独立应用窗口，也可以临时进入全屏。',
  appModeRecommended: '推荐',
  appModeInstallTitle: '安装 Farming 2',
  appModeInstallDescription: '以后从独立窗口打开，不显示标签栏、地址栏和浏览器扩展。',
  appModeInstallAction: '安装 Farming 2',
  appModeInstallStepOne: '打开 Chrome 右上角 ⋮，选择“投放、保存和分享”。',
  appModeInstallStepTwo: '选择“将网页安装为应用”，以后从 Farming 2 应用图标打开。',
  appModeInstallUnavailableTitle: '无法安装为浏览器应用',
  appModeInstallUnavailableInsecure: '当前部署使用不安全的 HTTP 连接，浏览器无法将其安装为应用。',
  appModeInstallUnavailableBrowser: '当前浏览器没有为此部署提供应用安装入口。',
  appModeFullscreenTitle: '暂时全屏',
  appModeFullscreenDescription: '只为当前窗口隐藏浏览器控制，按 Esc 即可退出。',
  newSubagent: '新建子 Agent',
  subagent: '子 Agent',
  delegationDecision: '需要处理',
  farmingActivity: { delegate: '正在分派任务', review: '正在查看子 Agent 进度', board: '正在同步看板', title: '正在命名对话', organize: '正在协调任务' },
  delegatedWork: 'Subagents',
  delegatedFinished: '已结束',
  delegatedFinishedCount: count => `${count} 项已结束`,
  delegatedProgress: (running, queued, review, blocked) => [
    running && running + ' 项进行中', queued && queued + ' 项排队', review && review + ' 项已交回', blocked && blocked + ' 项受阻',
  ].filter(Boolean).join(' · '),
  delegatedUpdates: count => count + ' 个子 Agent 已回报',
  taskProgressEstimate: percent => `预估进度 · ${percent}%`,
  taskProgressRingLabel: (percent, message) => message
    ? `预估进度 ${percent}%：${message}`
    : `预估进度 ${percent}%`,
  taskProgressUpdated: age => `进度更新 ${age}`,
  taskProgressLastActive: age => `最后活动 ${age}`,
  showRelatedAgents: '显示资源和子 Agent',
  hideRelatedAgents: '隐藏资源和子 Agent',
  extractedText: '提取的正文',
  downloadOriginal: '下载原文件',
  showPastedTextInField: '在输入框中显示',
  quoteContextLabel: '引用内容',
  quoteSelection: '引用提问',
  quoteSelectFirst: '请先在编辑器中选择代码。',
  quoteSelectionTooLong: '选区过长，最多可引用 6,000 个字符。',
  quoteInParent: '引用到父会话',
  nativeChildDescription: '委派任务 · 由父 Agent 控制此会话。',
  relatedWaitingPermission: '等待批准',
  questionLocateFailed: '未能在当前可读取的聊天记录中定位该问题。',
  questionAnswered: '已回答',
  questionSkipped: '已跳过',
  questionUnavailable: '当前无法回答',
  questionClosed: '该提问已结束',
  questionDetails: '补充要求',
  questionPending: '待回答',
  questionAsyncHint: '可在本轮结束前回答。',
  questionCount: count => `${count} 个待回答问题`,
  questionLater: '稍后回答',
  questionSkip: '跳过',
  questionOpenLink: '打开链接',
  questionUnsupportedLink: 'Agent 提供的链接不受支持。',
  questionContinue: '继续',
  questionWaiting: '正在等待 Agent 确认完成…',
  questionSubmit: '提交回答',
  questionExpand: '展开',
  questionCollapse: '收起问题',
  questionRunning: '运行中',
  questionSubmitting: '正在提交…',
  questionUncertain: '回答结果尚未确认，请刷新核实状态后再操作。',
  questionFailed: '回答提交失败。',
  questionChoose: '请选择…',
  questionRequired: label => `请填写或选择${label}。`,
  relatedWaitingInput: '等待输入',
  relatedStatusUnavailable: '状态不可用',
  relatedFinished: count => `已结束 · ${count}`,
  archiveFinishedRelated: '在此侧栏归档已结束的子 Agent',
  relatedOpenDetails: '查看子 Agent 详情',
  relatedShowMore: '显示更多',
  relatedShowLess: '收起',
  askInSubagent: '在子 Agent中提问',
  terminalView: '终端',
  transcriptView: '对话',
  chooseLaunchHome: '右键选择 Home 启动',
  launchDefaultHome: '默认启动 Home',
  chatWideWidth: '宽屏展示',
  chatStandardWidth: '恢复标准宽度',
  switchToTerminal: '切换到终端',
  switchToChat: '切换到对话',
  collapseComposer: '收起输入框',
  restoreComposer: '唤出输入框',
  expandComposer: '展开编辑',
  closeExpandedComposer: '收起',
  editMessage: '编辑消息',
  agentOpeningResume: '正在恢复会话…',
  agentOpeningWaiting: '正在等待 Agent 状态…',
  agentOpeningChecking: '正在查询恢复状态…',
  agentOpeningFailed: '无法打开此会话',
  agentOpeningUncertain: '尚不能确认恢复结果，请先查询状态。',
  agentOpeningLeaveNote: '你可以返回或打开其他内容，这不会停止 Agent。',
  agentOpeningCheck: '查询状态',
  agentOpeningIssues: {
    session_external_writer: { title: '其他客户端正在使用此会话', help: '请在另一个应用、命令行或 IDE 中关闭该会话，然后重新连接。' },
    session_local_owner: { title: '另一个 Farming Agent 已打开此会话', help: '请返回正在使用该会话的 Agent，或等它释放会话后重新连接。' },
    session_missing: { title: '未找到会话历史', help: '请检查所选的 Agent Home 是否正确，以及原始会话记录是否仍在该目录中。' },
    session_internal: { title: '未能恢复会话', help: 'Agent 返回了内部错误。请查看错误详情后再重试。' },
  },
  agentOpeningPreview: '只读查看历史',
  agentOpeningDetails: '错误详情',
  agentChatStarting: '正在启动 Chat，可以先输入。',
  agentTranscriptSyncing: '正在同步聊天历史...',
  agentTranscriptPeerReceipts: (count: number) => `${count} 条 Codex 加密消息`,
  agentTranscriptPeerBodyUnavailable: 'Codex 发来一条加密消息。',
  agentTranscriptUnavailable: '无法加载此会话的 Chat 历史。',
  agentTranscriptEmpty: '还没有对话。',
  agentTranscriptImageGroup: count => `${count} 张图片`,
  imageUnavailable: label => `图片无法加载：${label}`,
  agentTranscriptWaiting: 'Agent 仍在工作...',
  agentTranscriptMissingFinalReply: '本轮执行未产生最终回复',
  agentTranscriptInterrupted: '已中止',
  agentTranscriptUsageLimit: '使用额度已用尽',
  agentTranscriptUsageLimitHelp: '请检查此 Agent 实际使用的账号及其额度或余额。同一账号下的其他 Agent 也可能受影响。请按下方服务商提供的重置时间或账号说明处理后，再继续任务。',
  agentTranscriptProcess: '执行过程',
  independentTask: '独立任务',
  awaitedCommand: '本轮等待',
  scheduledTaskLabel: '定时唤醒',
  stopCurrentTurn: '停止当前轮次',
  stopSubagent: '终止子 Agent',
  stopSubagentFailed: '无法终止子 Agent',
  backgroundTurnStopScope: '本轮等待的部分命令只能随整个轮次一起中断。',
  backgroundTaskDetails: '后台任务详情',
  backgroundStopRequested: '已请求终止',
  requestBackgroundTaskStop: name => `请 Agent 终止 ${name}`,
  stopBackgroundTask: name => `终止 ${name}`,
  detachedCommandActivity: count => `${count} 个独立后台任务运行中`,
  backgroundCommandActivity: count => count ? `等待 ${count} 个后台命令` : '等待 Agent 继续回复',
  scheduledWakeCountdownMinutes: minutes => `约 ${minutes} 分钟后继续`,
  scheduledWakeCountdownSoon: '即将继续',
  scheduledWakeActivity: (count, countdown) => countdown
    ? (count > 1 ? `${count} 个定时唤醒 · ${countdown}` : `定时等待 · ${countdown}`)
    : `${count} 个定时唤醒`,
  scheduledTasksTruncated: (shown, total) => `仅显示前 ${shown} / 共 ${total} 个定时唤醒`,
  agentTranscriptBackgroundWorking: '后台执行中',
  agentTranscriptBackgroundRun: '后台执行',
  agentTranscriptBackgroundWorkingFor: duration => `后台执行中 · ${duration}`,
  agentTranscriptBackgroundWorkedFor: duration => `后台执行 · 用时 ${duration}`,
  agentTranscriptSyncingLive: '正在同步执行状态…',
  agentTranscriptWorking: '处理中',
  agentTranscriptLastActivity: title => `最近活动：${title}`,
  agentTranscriptThinking: '思考中',
  agentTranscriptRepeatedResponse: '较早回复 · 与最终回复相同',
  agentTranscriptRepeatedThought: '思考 · 正文与最终回复相同',
  agentTranscriptRunning: '运行命令中',
  agentTranscriptReading: '读取文件中',
  agentTranscriptSearching: '搜索中',
  agentTranscriptEditing: '修改文件中',
  agentTranscriptPlanActive: '执行计划中',
  agentTranscriptPlanProgress: (completed, total) => `执行计划 ${completed}/${total}`,
  agentTranscriptFetching: '获取信息中',
  agentTranscriptUsingTool: '调用工具中',
  agentTranscriptActionRunning: title => `正在执行：${title}`,
  agentTranscriptActionFailed: title => `失败：${title}`,
  agentTranscriptActivityJustNow: '最近活动：刚刚',
  agentTranscriptActivityAgo: duration => `最近活动：${duration}前`,
  agentTranscriptTerminalStatusUnavailable: '终端状态未能同步。',
  agentTranscriptRetryTerminalStatus: '重试',
  agentTranscriptActionGroup: counts => Array.from(counts, ([kind, count]) => ({
    edit: `编辑文件 ${count} 次`,
    read: `读取文件 ${count} 次`,
    search: `搜索代码 ${count} 次`,
    execute: `执行 ${count} 条命令`,
    fetch: `获取资源 ${count} 次`,
    tool: `调用工具 ${count} 次`,
  })[kind]).join('，'),
  agentTranscriptDuration: (minutes, seconds) => [minutes && `${minutes} 分`, seconds && `${seconds} 秒`].filter(Boolean).join(' '),
  agentTranscriptWorkingFor: duration => `已运行 ${duration}`,
  agentTranscriptWorkedFor: duration => `用时 ${duration}`,
  agentTranscriptCompactingContext: '正在压缩上下文',
  agentTranscriptSteerCount: count => `${count} 条用户补充`,
  agentTranscriptProcessCount: count => `${count} 个事件`,
  agentTranscriptCollaborationInProgress: '进行中',
  agentTranscriptCollaborationHeading: 'Agent 动态',
  agentTranscriptCollaborationCompleted: '已完成',
  agentTranscriptCollaborationInterrupted: '已暂停',
  agentTranscriptCollaborationFailed: '失败',
  agentTranscriptCollaborationPending: '准备中',
  agentTranscriptCollaborationClosed: '已关闭',
  agentTranscriptCollaborationActionCompleted: '动作已完成',
  agentTranscriptCollaborationPauseRequested: '已请求暂停',
  agentTranscriptCollaborationChildCount: count => `${count} 个子 Agent`,
  agentTranscriptCollaborationRecorded: '活动记录',
  agentTranscriptCollaborationStarted: '已创建',
  agentTranscriptCollaborationUpdated: '已发送消息',
  agentTranscriptCollaborationRecipient: name => `发给 ${name}`,
  agentTranscriptCollaborationOpenPeer: '打开 Agent',
  agentTranscriptCollaborationCancelled: '已取消',
  agentTranscriptCollaborationMessageCount: count => `${count} 条 Agent 消息`,
  agentTranscriptCollaborationUnknown: '结果未知',
  agentTranscriptCollaborationSending: '正在发送消息',
  agentTranscriptMessageExpand: '展开全文',
  agentTranscriptMessageLoadFailed: '未能读取完整消息。',
  agentTranscriptCollaborationEarlierActivities: count => `显示更早 ${count} 条活动`,
  agentTranscriptCollaborationEarlierEvidence: count => `显示更早 ${count} 条记录`,
  agentTranscriptCopyDetails: '复制详情',
  agentTranscriptCopiedDetails: '已复制',
  agentTranscriptCopyAnswer: '复制答复',
  agentTranscriptCopiedAnswer: '已复制答复',
  agentTranscriptFork: '在新 Agent 中继续',
  agentTranscriptModelChanged: '模型',
  agentTranscriptModelBoundaryUnavailable: '历史边界不可用',
  agentTranscriptForkedFromAgent: '从原 Agent 继续',
  agentTranscriptForkBoundaryUnavailable: '分叉自原 Agent · 历史边界不可用',
  agentTranscriptReviewChanges: 'Review',
  agentTranscriptReviewAndCommit: 'Commit',
  agentTranscriptReviewAndCommitPrompt: 'commit',
  agentTranscriptGitDiff: 'Git diff',
  agentTranscriptGitDiffLastCommit: 'Git diff last commit',
  agentTranscriptShowChanges: '展开文件改动',
  agentTranscriptShowMoreChanges: (count) => `展开更多文件 · 还剩 ${count} 个`,
  agentTranscriptLoadingChanges: '正在加载准确改动…',
  agentTranscriptChangesUnavailable: '部分准确文件详情无法加载。',
  agentTranscriptTechnicalDetails: '技术详情',
  agentTranscriptChangeKept: '已保留',
  agentTranscriptChangeReverted: '已撤销',
  agentTranscriptShowMoreFiles: count => `显示另外 ${count} 个文件`,
  agentTranscriptJumpToTurnStart: '定位到该轮起点',
  codexGoalTitle: '目标',
  codexGoalEmpty: '没有活动目标',
  codexGoalOpen: '打开目标控制',
  codexGoalObjective: '目标内容',
  codexGoalStatus: '状态',
  codexGoalTokenBudget: 'Token 预算',
  codexGoalNoBudget: '不限制',
  codexGoalUsage: (tokens, seconds) => `${tokens.toLocaleString()} tokens · ${Math.round(seconds / 60)} 分钟`,
  codexGoalStatusLabel: status => ({
    active: '进行中',
    paused: '已暂停',
    blocked: '已阻塞',
    usageLimited: '用量受限',
    budgetLimited: '预算受限',
    complete: '已完成',
  }[status] ?? status),
  codexGoalEdit: '编辑',
  codexGoalStart: '启动',
  codexGoalStop: '停止',
  codexGoalDelete: '删除',
  codexGoalSave: '保存目标',
  codexGoalClear: '清除',
  codexGoalSaving: '保存中...',
  searchProjectsOrAgents: '搜索项目、Agent 或文件',
  searchAll: '全部',
  searchCurrentAgents: '当前 Agent',
  searchSessionHistory: '历史会话',
  searchResultType: '结果类型',
  searchFileScope: '搜索已挂载项目中的文件名和目录名，可输入路径缩小范围；历史会话可能来自其他目录。',
  searchNoFiles: '已挂载项目中没有匹配的文件或目录。',
  searchFilesAndFolders: '文件与目录',
  searchFolders: '目录',
  searchCodeContents: '搜索代码正文',
  searchCodeContentsPlaceholder: '在项目代码正文中搜索…',
  searchMatchCase: '区分大小写',
  searchWholeWord: '全词匹配',
  searchRegex: '使用正则表达式',
  searchAllProjects: '全部项目',
  searchPathFilterPlaceholder: '限定子目录（如 src/）',
  searchContentMatchesSummary: (matches, files) => `${files} 个文件中共 ${matches} 处匹配`,
  searchContentEmpty: '未找到匹配的代码行。',
  searchInvalidRegex: detail => detail ? `正则表达式无效：${detail}` : '正则表达式无效。',
  checkpointTitle: '轮次检查点',
  checkpointCount: count => `${count} 个快照`,
  checkpointTurnLabel: '轮次快照',
  checkpointSafetyBackup: '回滚前备份',
  checkpointFilesChanged: count => `${count} 个文件`,
  checkpointUndoTurn: '撤销本轮改动',
  checkpointRestoreAfter: '恢复到此轮之后',
  checkpointConfirmUndo: '将工作区回滚到此轮之前？回滚前会自动保存一份安全备份。',
  checkpointConfirmRestoreAfter: '将工作区恢复到此轮之后？恢复前会自动保存一份安全备份。',
  checkpointConfirmButton: '确认回滚',
  checkpointRestoring: '回滚中…',
  checkpointBusyHint: '请等待当前轮次完成后再执行回滚。',
  checkpointRestoredSummary: (files, hasSafetyBackup) => hasSafetyBackup
    ? `已恢复 ${files} 个文件 · 已自动保存安全备份。`
    : `已恢复 ${files} 个文件。`,
  checkpointNoDiff: '该检查点没有可展示的文本差异。',
  openingDirectory: '正在打开目录…',
  searchDirectoryOpenFailed: path => `无法打开目录：${path}。目录可能已移动、无法访问，或所属项目已被移除。`,
  searchWorkingDirectory: '工作目录',
  clearSearch: '清空搜索',
  projectsAndAgents: '项目与 Agent',
  noAgentsYet: '还没有 Agent。',
  noMatchingProjectsOrAgents: '没有匹配的项目或 Agent。',
  openNavigation: '打开导航',
  closeNavigation: '关闭导航',
  resizeNavigation: '调整导航宽度',
  resizeAgentSidePanel: '调整 Agent 面板宽度',
  openOptions: '打开选项',
  openSettings: '设置',
  agentActions: 'Agent 操作',
  appearanceSystem: '外观：跟随系统',
  appearanceLight: '外观：浅色',
  appearanceDark: '外观：深色',
  appearancePaper: '外观：纸张',
  languageEnglish: '语言：English',
  languageChinese: '语言：中文',
  dynamicPinning: '动态置顶',
  followUp: '待跟进',
  markFollowUp: '标记',
  unmarkFollowUp: '取消标记',
  pinAgent: '置顶 Agent',
  unpinAgent: '取消置顶',
  pinProject: '置顶项目',
  unpinProject: '取消置顶项目',
  copyPath: '复制路径',
  revealInFinder: '在访达中显示',
  revealInFinderFailed: '无法在访达中显示项目',
  createPermanentWorktree: '创建永久 worktree',
  worktreeCreation: {
    title: '创建 Worktree', branch: '分支名称', source: '起点', directory: '目录', create: '创建', creating: '创建中…',
    checking: '检查名称与目录', checkout: '正在检出文件', register: '添加到项目列表', minimize: '收起',
    verifying: '正在确认创建结果', unconfirmed: '创建结果尚未确认', checkStatus: '检查状态', useDefault: '使用可用的默认名称',
    elapsed: '秒', open: '打开项目', created: 'Worktree 已创建',
    previewFailed: '无法检查 Worktree 名称', storageFailed: '无法保存用于恢复的操作记录，尚未开始创建。',
  },
  permanentWorktreeCreated: '已创建永久 worktree',
  permanentWorktreeFailed: '创建永久 worktree 失败',
  markAllAsRead: '全部标为已读',
  renameAgent: '重命名 Agent',
  renameProject: '重命名项目',
  createBrowser: '创建浏览器',
  createIsolatedDesktop: '创建 Docker 中的桌面（实验性）',
  archiveAgent: '归档',
  reorderAgentFailed: '调整 Agent 顺序失败',
  changesRestored: '未保存，已恢复原状态',
  changesUnconfirmed: '保存尚未确认，连接恢复后请再核对',
  reorderProjectFailed: '调整项目顺序失败',
  markAsUnread: '标为未读',
  copyWorkingDirectory: '复制工作目录',
  copiedWorkingDirectory: '已复制工作目录',
  copyFailed: '复制失败',
  sharePage: '分享当前页面',
  copyReadOnlyShareLink: '复制只读分享链接',
  readOnlyShareExpires: expiresAt => `只能查看 · 有效至 ${new Date(expiresAt).toLocaleString('zh-CN', { hour12: false })}`,
  copiedReadOnlyShareLink: expiresAt => `只读分享链接已复制；只能查看，有效至 ${new Date(expiresAt).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short', hour12: false })}`,
  scanToOpenOnPhone: '手机扫码打开',
  readOnlyShareLinkReady: '当前页面只读链接',
  readOnlyShareCopyFailed: '链接已生成，复制失败；可重试或选中下方链接手动复制。',
  readOnlyShareCopyUncertain: '链接已生成，无法确认复制结果；可选中下方链接手动复制。',
  copiedShareLink: '当前页面只读链接已复制',
  shareLinkVisibility: '只能查看，不能修改；链接会随倒计时过期。',
  copyFullAccessShareLink: '复制完整控制口令链接',
  copiedFullAccessShareLink: '完整控制口令链接已复制',
  rotateOwnerToken: '轮转完整控制口令',
  rotatingOwnerToken: '正在轮转完整控制口令',
  rotateOwnerTokenFailed: '无法轮转完整控制口令',
  shareQrFullAccessWarning: '二维码包含完整控制口令链接。',
  shareQrReadOnlyWarning: '二维码包含当前页面的只读链接。',
  shareLinkFailed: '分享链接不可用',
  sharedLocationUnavailable: path => `无法定位分享路径：${path}`,
  sharedFileFallback: path => `分享的文件已不可用，已打开所在目录：${path || '.'}`,
  shareLinkExpired: '已过期',
  refreshShareLink: '刷新',
  brandStoryOrigin: 'Farming Code 从一个简单的问题出发：当多个 Coding Agent 同时工作，人不该在终端、编辑器和浏览器标签页之间反复切换。',
  brandStoryPurpose: '它把对话、终端、项目文件与进展放在一个安静的工作空间里，让注意力留在真正重要的事情上。',
  brandGithub: 'GitHub',
  brandStarSupport: '支持 Farming',
  brandStarAction: '在 GitHub 上为 Farming 加 Star',
  brandStarring: '正在 GitHub 上加 Star…',
  brandFlowerReplay: '重播动画',
  brandStarOpenGithub: '在 GitHub 打开 Farming 仓库',
  renameInstance: '重命名实例',
  instanceNameTitle: '重命名 Farming 实例',
  instanceNameDescription: '这个名称会显示在此机器的侧边栏和浏览器页签中。',
  instanceNamePlaceholder: '机器名称',
  instanceNameSaveFailed: '无法保存实例名称。',
  mobileShareTitle: '分享页面',
  mobileForwardTitle: '转发当前页面',
  mobileForwardHint: '复制链接，发送给其他人。',
  mobileShareCopyAction: '复制链接',
  mobileShareCopied: '已复制',
  mobileInstallTitle: '添加到主屏幕',
  mobileInstallChromeHint: '确认已使用系统浏览器或 Chrome 打开当前页面。',
  mobileInstallShareStep: '点浏览器工具栏里的“分享”。',
  mobileInstallMoreStep: '没看到时，点 •••，再点“分享”。',
  mobileInstallAddStep: '选择“添加到主屏幕”。',
  mobileInstallOpenStep: '以后从主屏幕的 Farming 图标进入。',
  mobileShareInstalled: 'Farming 已经作为主屏幕 App 打开。',
  forkSameWorktree: '在新 Agent 中继续',
  handoffAgent: '交接给新 Agent',
  handoffFrom: name => `来源：${name}`,
  handoffContext: '交接上下文',
  handoffReadFirst: '先阅读原会话，再等待你的指示。',
  handoffWorkspace: '工作区（沿用来源）：',
  agentRuntimeLabel: name => `${name} 运行方式`,
  handoffDescription: '选择 Agent 类型和 Home。新 Agent 会先阅读原会话，说明理解，然后等待你的指示。',
  handoffSourceUnavailable: '会话尚未确认，暂时无法交接',
  handoffHomeUnavailable: 'Agent Home 尚未确认，暂时无法交接',
  handoffFailed: '未能确认交接结果。保持当前选择重试，可核对结果。',
  handingOff: '正在交接…',
  forkNewWorktree: '在新 worktree 中继续',
  newWorktreeFork: '使用独立 worktree 继续',
  scheduledTask: '周期任务',
  archiveAgentQuestion: '归档 Agent？',
  openSession: '打开会话',
  pinChat: '置顶会话',
  unpinChat: '取消置顶会话',
  archiveChat: '归档',
  archivedChat: '已归档会话',
  viewArchivedChat: '查看',
  undoArchiveChat: '撤销',
  undoArchiveTimedOut: '撤销归档超时，正在刷新当前会话状态。',
  archiveChats: '归档所有会话',
  archiveProject: '归档项目',
  removeProject: '移除项目',
  removeProjectQuestion: name => `移除“${name}”？`,
  removeProjectDescription: 'Farming 会先释放以下项目资源，再将项目从侧边栏移除。',
  removeProjectAgents: count => `将归档 ${count} 个 Agent`,
  removeProjectSessions: count => `将归档 ${count} 个会话`,
  removeProjectFiles: count => `将关闭 ${count} 个文件页签`,
  removeProjectUnsavedChanges: '未保存的文件改动仍可从最近关闭的页签记录中恢复。',
  archiveAndRemoveProject: '归档并移除',
  removingProject: '正在移除…',
  removeProjectInventoryUnavailable: '请等待项目 Agent 列表加载完成后再移除。',
  removeProjectArchiveAgentsFailed: '部分 Agent 无法归档，项目尚未移除；重试时会以剩余资源为准。',
  removeProjectArchiveSessionsFailed: '部分会话无法归档，文件页签保持打开，项目尚未移除。',
  removeProjectCloseFilesFailed: '部分文件页签无法关闭，项目尚未移除。',
  removeProjectFailed: '相关资源已释放，但项目移除失败。',
  deleteWorktree: '彻底删除 worktree',
  deleteWorktreeQuestion: '彻底删除 worktree？',
  deleteWorktreeDescription: '这会彻底删除该 worktree 及其中的所有文件。',
  forceDelete: '彻底删除',
  cancel: '取消',
  retry: '重试',
  reconnect: '重新连接',
  save: '保存',
  saving: '正在保存…',
  deleting: '正在删除…',
  acknowledgeUnprovenAcpExit: '确认已退出并归档',
  acknowledgeUnprovenAcpExitDescription: title => `Farming 无法证明 ${title} 的旧版 ACP 进程在升级时已经退出。请先在操作系统层确认进程已退出；继续操作只会归档 Farming 元数据，不会停止未知进程。`,
  permissionModeLabel: (value, fallback) => ({
    ask: '请求批准',
    approve: '自动批准',
    full: '完全访问',
    custom: '自定义',
    default: '默认',
    auto: '自动',
    acceptEdits: '接受编辑',
    dontAsk: '不询问',
    plan: '计划',
    bypassPermissions: '绕过权限',
  }[value] ?? fallback),
  permissionModeDescription: (value, fallback) => ({
    ask: '新 Codex 会话以 workspace-write 沙箱启动，并对不可信操作询问',
    approve: '新 Codex 会话以 workspace-write 沙箱启动，并在 Codex 请求时询问',
    full: '新 Codex 会话绕过批准和沙箱；仅用于可信沙箱',
    custom: '新 Codex 会话使用 config.toml 中定义的权限',
    default: '新 Claude Code 会话使用默认设置',
    auto: '新 Claude Code 会话以 auto 权限模式启动',
    acceptEdits: '新 Claude Code 会话允许文件编辑，其他高风险操作仍会询问',
    dontAsk: '新 Claude Code 会话在支持时尽量避免交互式批准',
    plan: '新 Claude Code 会话以计划权限模式启动',
    bypassPermissions: '新 Claude Code 会话绕过权限检查；仅用于可信沙箱',
  }[value] ?? fallback),
  acpModeLabel: (value, fallback) => ({
    'read-only': '只读',
    agent: '工作区',
    'agent-full-access': '完全访问',
    auto: '自动',
    default: '手动批准',
    acceptEdits: '接受编辑',
    agent_decides: '接受编辑',
    plan: '计划',
    dontAsk: '不询问',
    bypassPermissions: '完全访问',
    build: '执行',
  }[value] ?? fallback),
  acpModeDescription: (value, fallback) => ({
    'read-only': '默认只读和分析；写文件或运行需要更高权限的命令时会请求批准，网络默认关闭',
    agent: '可在当前工作区内读写文件并运行沙箱命令；使用网络或访问工作区外内容时会请求批准',
    'agent-full-access': '可访问工作区外文件并使用网络，且不再请求批准；仅用于可信环境',
    auto: '由模型分类器自动批准或拒绝权限请求',
    default: '需要权限的操作会先请求批准',
    acceptEdits: '自动批准文件编辑；其他需要权限的操作仍会询问',
    agent_decides: '自动批准文件编辑；需要交互式批准的命令需在 Terminal 中执行',
    plan: '只进行规划和检查，不修改文件',
    dontAsk: '不弹出权限询问；未经预先允许的操作会直接拒绝',
    bypassPermissions: '绕过权限检查；仅用于可信环境',
    build: '按照该 Agent 已配置的权限执行工具',
  }[value] ?? fallback),
  reasoningOptionLabel: (value, fallback) => ({
    config: '使用配置',
    low: '低',
    medium: '中',
    high: '高',
    xhigh: '超高',
    max: '最高',
    persistent: '持续',
  }[value] ?? fallback),
  serviceTierLabel: (value, fallback) => ({
    default: '标准',
    priority: '快',
    ultrafast: '极速',
    flex: '弹性',
  }[value] ?? fallback),
  serviceTierDescription: (value, fallback) => ({
    default: '默认速度',
    priority: '1.5 倍速度，用量增加',
  }[value] ?? fallback),
  messageMode: '消息',
  goalMode: '目标',
  goal: {
    status: { active: '进行中', paused: '已暂停', blocked: '受阻', waiting: '待验收', complete: '已完成', cancelled: '已取消',
      limited: '已达上限', budgetLimited: '已达预算上限', usageLimited: '已达用量上限' },
    edit: '编辑目标', pause: '暂停', resume: '恢复', clear: '取消目标', complete: '标记完成',
    keep: '保留目标', confirm: '确定取消目标？对话记录会保留，正在执行的工作可能继续。',
    clearPrompt: '确定取消目标并停止它正在执行的轮次？对话记录会保留。',
    saveResume: '保存并恢复', pauseSave: '暂停并保存', usage: '已用 Token', budget: 'Token 预算', elapsed: '用时',
    timeUnits: ['小时', '分', '秒'],
    turns: '轮次',
    autopilot: '使用已开启的 Autopilot 模式。暂停会停止目标轮次，恢复时重新发送目标。权限设置保持不变。',
    persistent: '目标由 Agent 保存。命令无法启动任务时，Farming 会发送一轮工作请求。编辑或暂停会停止该请求。',
    command: '使用 Agent 的 /goal 命令。暂停会停止目标的前台轮次，恢复时重新发送目标。请查看结果后标记完成。',
    native: '暂停后不再自动开启下一轮。如需中断当前轮次，请在对话中点击停止。',
    restart: '暂停会清除 Agent 的原生目标，Farming 会保留目标文本。恢复时重新设置，进度可能重置。',
    prompt: 'Farming 每次发送一轮任务。查看结果后，可继续执行或标记完成。',
    readOnly: '此 Agent 仅提供目标状态查询。',
    changed: '目标已在别处更新，请核对最新版本再操作。',
    unavailable: '暂时无法管理目标，请检查会话后重试。',
    uncertain: '尚未确认操作结果，请先核对当前目标再重试。',
    exists: '已有目标，请打开上方的目标进行编辑或取消。',
    context: '含附件或引用的目标由 Farming 管理，附件和引用随第一轮任务发送。',
    required: '请输入目标内容。',
    limit: length => `请输入不超过 ${length.toLocaleString()} 个字符的目标。`,
  },
  planMode: '计划',
  askFollowUpChanges: '输入后续修改要求',
  signIn: {
    title: name => `登录 ${name}`,
    authenticate: '登录',
    pending: '正在登录…',
    credentials: '获取凭证',
    configure: vars => `请设置 ${vars || '所需环境变量'}，然后重启 Agent。`,
    deviceAction: '获取设备码',
    browserAction: '在主机上打开',
    useKey: '使用主机密钥',
    keyMissing: '未配置',
    terminal: '登录',
    waiting: '等待登录',
    starting: '正在启动登录…',
    input: '终端登录输入',
    send: '发送',
    sendFailed: '发送终端输入失败',
  },
  shellCommandPlaceholder: '输入 Shell 命令',
  describeAgentGoal: '描述这个 Agent 的目标',
  describePlanFirst: '描述需要先规划的事情',
  openAgentTerminalFirst: '先打开一个 Agent 终端',
  queuedMessages: count => `${count} 条排队消息`,
  sendQueuedMessage: '当前轮后发送',
  steerQueuedMessage: 'Steer',
  discardQueuedMessage: '丢弃排队消息',
  discardUnconfirmedMessage: '清除未确认消息',
  editQueuedMessage: '移出队列并编辑',
  messageAwaitingAcceptance: '等待 Agent 接收',
  messageNotAccepted: '未被接收',
  messageQueuedForDelivery: '排队等待发送',
  messageOutcomeUnknown: '发送结果待确认',
  messageOutcomeUnconfirmed: '仍未确认发送',
  checkSubmission: '核对状态',
  submissionQueueFull: '消息队列已满，请先处理待确认消息。',
  addContext: '添加上下文',
  attachFile: '附加文件',
  fileContext: '文件上下文',
  acpSignOut: '退出登录',
  acpSigningOut: '正在退出…',
  acpSignOutDescription: '退出当前 ACP Agent 登录',
  setObjective: '设置目标',
  planFirst: '先做计划',
  clearComposerMode: '清除输入模式',
  agentPermissionMode: 'Agent 权限模式',
  permissionsPrompt: '启动权限 profile',
  permissionProfileSavedForNextLaunch: '已保存给新 Agent。运行中的会话保留启动时的权限。',
  permissionProfileRestarting: '正在切换 Agent 权限…',
  runtimeSwitchIdentityUnavailable: '尚未确认此会话可恢复的 Session 身份，暂时无法切换 Chat/Terminal。',
  runtimeSwitchPending: '正在切换，请稍候',
  runtimeSwitchActiveTurn: '请等本轮结束后再切换',
  runtimeSwitchUnconfirmed: '会话尚未确认，暂时无法切换',
  runtimeModeRestarting: '正在重启 Agent…',
  terminalProfileApplying: '正在应用 Codex Terminal 模型…',
  terminalProfileApplied: 'Codex Terminal 模型已更新。',
  terminalProfileFailed: message => `Codex Terminal 模型未修改：${message}`,
  configurationDeferred: '模型调整将在当前任务结束后生效。',
  permissionDeferred: '权限调整将在当前任务结束后生效。',
  sessionSettingsDeferred: '会话设置调整将在当前任务结束后生效。',
  agentRestartTimedOut: 'Agent 重启超时。原 Agent 仍然可用，请重新切换。',
  permissionRestartHint: '运行中的 Agent 会重启以应用权限；如果还没有可 resume 的 Session ID，则启动一个新会话。',
  modelAndReasoning: '模型与推理',
  reasoning: '推理',
  speed: '速度',
  startDictation: '开始语音输入',
  stopDictation: '停止语音输入',
  speechUnsupported: '当前浏览器不支持语音识别',
  mobileDictationHint: '请点 iOS 键盘上的麦克风进行听写。',
  submissionPhases: { received: '确认接收中…', queued: '排队中…', preparing: '准备中…', 'waiting-turn': '等待当前轮次…', dispatching: '提交中…', submitted: '已提交', failed: '未发送', unknown: '核对提交结果中…' },
  sendingMessage: '正在发送…',
  sendMessage: '发送消息',
  interruptAgent: '中止 Agent',
  startOrSelectAgent: '启动或选择一个 Agent',
  startOrSelectAgentDescription: '项目在左侧。打开任意 Agent 终端时，不会关闭其他工作区。',
  emptyWorkspaceWelcome: '欢迎使用 Farming',
  emptyWorkspaceWelcomeDescription: '继续之前的工作，或开始一个新的 Agent。',
  emptyWorkspaceContinue: '继续之前的工作',
  emptyWorkspaceContinueDescription: '从历史记录恢复 Codex、Claude 等 Agent 会话。',
  emptyWorkspaceNewAgentDescription: '在当前项目开始一个新的编码任务。',
  plugins: '插件',
  emptyWorkspacePluginsDescription: '管理 Farming 和 Agent 可以使用的能力。',
  emptyWorkspaceKanbanDescription: '查看 Agent 任务进度和待评审事项。',
  emptyWorkspaceSearchDescription: '查找项目、Agent 和历史。',
  emptyWorkspaceShareDescription: '在手机或另一台设备打开。',
  emptyWorkspaceFocus: '专注模式',
  emptyWorkspaceFocusDescription: '隐藏干扰，专注当前任务。',
  emptyWorkspaceCollapseDescription: '给工作区更多空间。',
  historySummary: (_workspaces, _projects, archived, sessions) => `${archived + sessions} 个 History Agents`,
  searchHistory: '搜索历史记录',
  noHistoryYet: '还没有历史记录',
  noHistoryDescription: '从主页面移出的 Agent 会出现在这里。',
  historyAgents: 'History Agents',
  historyPagination: '历史记录分页',
  historyPageStatus: (page, totalPages, totalItems, hasMore) => `第 ${page} / ${totalPages}${hasMore ? '+' : ''} 页 · 已载入 ${totalItems} 条`,
  historyProviderSessionTotal: total => `已发现 ${total} 个 Provider 会话`,
  previousPage: '上一页',
  nextPage: '下一页',
  agentSessions: 'Agent 会话',
  recentWorkspaces: '最近工作区',
  agentsSessionsSummary: (agents, sessions) => `${agents} 个 Agent · ${sessions} 个会话`,
  projectAgentsSummary: (agents, unread, running) => [
    `${agents} 个 Agent`,
    `${unread} 个未读`,
    `${running} 个运行中`,
  ].join(' · '),
  restore: '恢复',
  continueRun: '继续',
  open: '打开',
  openOnMainPage: '已在主页面打开',
  archived: '已归档',
  pinned: '已置顶',
  unread: '未读',
  browserTabUnread: count => `${count} 条未读`,
  showMore: '显示更多',
  showMoreAgents: count => `再显示 ${count} 个 Agent`,
  showMoreAgentSessions: count => `再显示 ${count} 个 Agent 会话`,
  showLess: '收起',
  historyExpandProjects: '展开',
  historyCollapseProjects: '收起',
  historyOtherDirectories: count => `其他目录 (${count})`,
  historySyncingSessions: '正在同步会话…',
  historySessionLabel: '历史会话',
  showAgents: '展开 Agent',
  hideAgents: '隐藏 Agent',
  latest: '最新',
  upgrade: '升级',
  updating: '更新中',
  retryUpdate: '重试',
  checkForUpdates: '检查更新',
  updateFailed: '更新失败',
  upgradeToVersion: version => version ? `升级到 ${version}` : '升级 Farming Code',
  sessionFallbackTitle: providerName => `${providerName || 'Agent'} 会话`,
  resumeSessionAria: title => `恢复 ${title}`,
  resultsCount: count => `${count} 个结果`,
  noMatchingAgents: '没有匹配的 Agent',
  noMatchingSearchResults: '没有匹配的项目、Agent、会话或文件',
  fileSearchUnavailable: count => `${count} 个项目的文件与目录搜索暂不可用。`,
  fileSearchIncomplete: '当前可能仅显示部分文件和目录结果，请缩小搜索范围。',
  searchQueryTooLong: '搜索内容不能超过 4,096 个字符。',
  searchFileOpenFailed: path => `无法打开 ${path}。文件可能已移动或不再可访问。`,
  openingFile: '正在打开文件…',
  searchHint: '可按 Agent 标题、会话标题、Project 或文件路径搜索。',
  searchEmptyTitle: '开始搜索',
  searchEmptyDescription: '输入 Agent 标题、会话标题、Project 名称或文件路径。',
  agents: 'Agent',
  files: '文件',
  mainRepository: '主仓库',
  reviewUntracked: '审阅未跟踪文件',
  loadMoreChanges: '加载更多',
  submoduleVersionChange: '子模块版本变更',
  partialChanges: '部分结果',
  partialChangesDescription: '侧栏展示数量已达上限。可打开 Review 审阅此仓库的这类变更。',
  repositoryUnavailable: '不可用',
  repositoryUninitialized: '未初始化',
  historyRepository: '历史仓库',
  submodule: '子模块',
  submoduleUninitialized: '子模块 · 未初始化',
  stagedChanges: '已暂存',
  unstagedChanges: '未暂存',
  stagedAndUnstagedChanges: '已暂存 + 未暂存',
  changes: '变更',
  changedFiles: '变更文件',
  trackedChanges: '已跟踪',
  untrackedChanges: '未跟踪',
  reviewChanges: 'Review',
  refreshChanges: '刷新变更',
  worktrees: '工作树',
  showWorktrees: '查看仓库工作树',
  worktreeCurrent: '当前',
  worktreeMain: '主工作树',
  worktreeDetached: '游离',
  worktreeLocked: '已锁定',
  worktreePrunable: '可清理',
  worktreeLoadFailed: '无法加载仓库工作树',
  branches: '分支',
  branchLoadFailed: '无法加载本地分支',
  branchSwitching: '正在切换分支…',
  branchSwitchSucceeded: branch => `已切换到 ${branch}`,
  branchSwitchFailed: '无法切换分支',
  branchSwitchUncertain: '无法确认切换结果。请先刷新并检查 Git 状态，再决定是否重试。',
  branchStateChanged: '当前分支或提交已经变化。请检查刷新后的分支列表，再决定是否重试。',
  branchCheckedOutElsewhere: workspace => `已在工作树 ${workspace} 中检出`,
  branchInventoryTruncated: '仅显示前 200 个本地分支。',
  branchBlockedNotMainWorktree: '只有仓库主工作树支持切换分支。',
  branchBlockedDirtyWorktree: count => `当前有 ${count} 项未提交或未跟踪变更，请先处理这些变更。`,
  branchBlockedDirtyEditors: '请先保存或放弃编辑器中尚未保存的修改，再切换分支。',
  branchBlockedActiveAgents: '请等待正在执行的 Agent 任务结束。空闲会话可以保持打开；如果 Agent 刚变为空闲，请刷新。',
  branchBlockedPendingStarts: '请等待正在启动的 Agent 完成后再切换分支。',
  branchBlockedNoSwitchableBranch: '没有其他可切换的本地分支。',
  gitHistory: '历史',
  gitHistoryEmpty: '还没有提交',
  gitHistoryNotRepository: '当前项目不是 Git 仓库',
  gitHistoryLoadMore: '加载更多',
  gitHistoryView: '历史视图',
  gitHistoryCurrentScope: '当前',
  gitHistoryAllScope: '全部',
  gitHistoryCurrentBranch: '当前分支',
  gitHistoryAllBranches: '所有分支',
  gitHistoryCommitMessage: '提交说明',
  gitHistoryParent: '与父提交比较',
  gitHistoryRootCommit: '根提交',
  gitHistoryReviewCommit: 'Review 提交',
  gitHistoryCommitChanges: count => `${count} 个文件有变化`,
  gitHistoryNoChanges: '没有文件变化',
  gitHistoryChangesTruncated: '还有部分变更文件未展示',
  searchOrPathLine: '搜索或路径:行号',
  searchFilesOrJump: '搜索文件或跳转到路径行号',
  closeFileSearch: '关闭文件搜索',
  visibleFileDirectory: '当前可见内容的目录',
  searchInDirectory: '搜索目录',
  searchThisDirectory: '搜索此目录',
  openEditors: '打开的编辑器',
  loading: '加载中...',
  slashCatalogUnavailable: 'Skills 暂时不可用。',
  currentInfoLoadFailed: '当前信息加载失败。',
  searching: '搜索中...',
  noMatches: '无匹配',
  searchIgnoredFolders: '同时在已忽略目录中搜索',
  searchIncomplete: timeoutMs => `搜索提前停止（当前超时：${Math.round(timeoutMs / 1000)} 秒）`,
  terminalSearchPlaceholder: '在终端中查找',
  terminalSearchPrevious: '上一个匹配',
  terminalSearchNext: '下一个匹配',
  terminalSearchClose: '关闭终端搜索',
  terminalSearchCaseSensitive: '区分大小写',
  terminalSearchWholeWord: '全词匹配',
  terminalSearchRegex: '使用正则表达式',
  terminalSearchNoResults: '无结果',
  terminalSearchResults: (current, total) => `${current}/${total}`,
  terminalRecoveryRequesting: '正在获取终端状态…',
  terminalRecoveryInstalling: '终端状态已获取，正在恢复画面…',
  terminalRecoveryRetrying: delaySeconds => `终端状态获取失败，${delaySeconds} 秒后重试…`,
  terminalRecoveryElapsed: seconds => `已等待 ${seconds} 秒`,
  terminalRecoveryAttempt: attempt => `第 ${attempt} 次尝试`,
  resumeAgent: '恢复',
  resumeStoppedTitle: '从历史恢复',
  resumeStoppedDescription: '请选择要恢复的会话。已退出 Agent 的会话身份尚未确认。',
  resumeStoppedEmpty: '此 Agent Home 和工作目录中未找到匹配的会话。',
  resumeStoppedLoadFailed: '会话历史加载失败，请重试。',
  resumeStoppedIncomplete: '还有更多历史记录，可继续加载查找匹配会话。',
  resumeStoppedLoadMore: '加载更多',
  terminalStopped: 'Agent 已停止，终端为只读。',
  terminalSessionUnavailable: '终端会话不可用',
  acpPermissionAllow: '允许',
  acpPermissionTitle: 'Agent 需要权限',
  acpPermissionTool: '请求使用工具',
  file: '文件',
  folder: '文件夹',
  go: '跳转',
  moreMatchesOmitted: '更多匹配已省略',
  containsUncommittedChanges: '包含未提交改动',
  changedOnDisk: '磁盘上已变更',
  symbolicLink: '符号链接',
  symbolicLinkTarget: target => `符号链接 → ${target}`,
  externalSymbolicLinkReadOnly: '只读：链接目标位于当前项目之外',
  externalFileReadOnly: '只读：文件位于当前项目之外',
  shareViewReadOnly: '只读：当前为只读分享视图',
  fileReadOnly: '只读',
  largeFileReadOnly: '该大文件已完整打开，当前为只读模式。',
  largeFileTruncated: '该大文件仅显示开头部分，内容不完整且不可编辑。',
  htmlPreviewTooLarge: 'HTML 预览上限为 128 MiB。可切换到源码查看开头部分。',
  htmlPreviewFailed: '无法加载完整的 HTML 预览。如果文件已更新，请重新打开。',
  unsavedChanges: '未保存改动',
  gitStatus: status => `Git 状态：${status}`,
  renameEntry: name => `重命名 ${name}`,
  fileActions: name => `${name} 的文件操作`,
  newFile: '新建文件',
  newFolder: '新建文件夹',
  refreshFiles: '刷新文件',
  refreshingFiles: '正在刷新文件…',
  filesRefreshed: '文件已刷新',
  filesRefreshFailed: '文件刷新失败',
  spreadsheetLoading: '正在加载表格…',
  blend: {
    preview: '三维预览 · 近似材质', loading: '正在加载模型…',
    failed: '模型加载失败。如果文件已更改，请刷新文件。',
    large: '场景超出交互预览上限，请使用 Blender 查看完整场景。',
    unsupported: '没有可读取的几何体。交互预览支持 Blender 5 的网格和毛发曲线。',
    webgl: '三维预览需要浏览器支持 WebGL 2。', curves: '曲线', wire: '线框', full: '完整场景', reset: '重置视角',
  },
  videoPlaybackFailed: '视频无法播放，文件可能已更改，或浏览器不支持该编码。',
  videoExpand: '放大视频',
  videoRestore: '返回小窗',
  videoOpenFile: '在文件中打开视频',
  videoUnavailable: label => `视频不可用：${label}`,
  audioPlaybackFailed: '音频无法播放，文件可能已更改，或浏览器不支持该编码。',
  audioFormat: format => format ? `${format} 音频` : '音频',
  audioPlay: '播放',
  audioPause: '暂停',
  audioSeek: '播放进度',
  saveAudioCopy: '另存为…',
  audioUnavailable: label => `音频不可用：${label}`,
  spreadsheetSheet: '工作表',
  spreadsheetFind: '查找',
  spreadsheetFindPlaceholder: '在工作表中查找',
  spreadsheetNoMatch: '没有匹配的单元格',
  spreadsheetAddress: '单元格地址',
  spreadsheetCopy: '复制选区',
  spreadsheetCopied: '已复制',
  spreadsheetCopyFailed: '复制失败。请重试，或选中下方文本手动复制。',
  spreadsheetQuoteTooLarge: '请选择更小的引用范围（最多 200 个单元格、5,600 个字符）。',
  spreadsheetQuoteUnavailable: '文件版本不可用，请刷新后再引用。',
  spreadsheetRowsColumns: (rows, columns) => `${rows.toLocaleString()} 行 × ${columns.toLocaleString()} 列`,
  spreadsheetFormulaNoCache: '公式没有缓存结果',
  spreadsheetMissingFormulaCaches: count => `${count.toLocaleString()} 个公式单元格没有缓存结果。`,
  spreadsheetHiddenContent: '工作簿包含隐藏的工作表、行或列。',
  spreadsheetHidden: '已隐藏',
  spreadsheetParseFailed: '无法预览表格',
  refresh: '刷新',
  rename: '重命名',
  copyRelativePath: '复制相对路径',
  copyAbsolutePath: '复制绝对路径',
  copyShareUrl: '拷贝分享 URL',
  delete: '删除',
  deleteFolderContents: path => `删除文件夹及其所有内容：${path || ''}`,
  deleteFile: path => `删除文件：${path || ''}`,
  saveFile: '保存文件',
  savingFile: '正在保存文件',
  reloadFile: '重新加载文件',
  overwriteChangedFile: '覆盖已变更文件',
  openFileDiff: '打开文件 Diff',
  openFileDiffFor: path => `打开 ${path} 的 Diff`,
  closeDiff: '关闭 Diff',
  diffNavigation: '变化导航',
  previousDiffChange: '上一处变化',
  nextDiffChange: '下一处变化',
  openFilePreview: '打开预览',
  showFileSource: '显示源码',
  enableWordWrap: '开启折行',
  disableWordWrap: '关闭折行',
  openMarkdownPreview: '打开 Markdown 预览',
  showMarkdownSource: '显示 Markdown 源码',
  openMarkdownSplitPreview: '打开 Markdown 侧边预览',
  closeMarkdownSplitPreview: '关闭 Markdown 侧边预览',
  useWideMarkdownLayout: '使用 Markdown 宽屏布局',
  useReadableMarkdownWidth: '使用 Markdown 易读宽度',
  markdownPreviewFor: path => `${path} 的 Markdown 预览`,
  markdownFrontMatter: 'Front matter',
  markdownHeadingAnchor: '跳转到这个标题',
  markdownOutline: '文档目录',
  markdownCloseOutline: '关闭文档目录',
  markdownBackToTitle: title => `回到文首，${title}`,
  markdownOpenOutline: title => `查看目录，${title}`,
  markdownToggleHeading: (name, expanded) => `${expanded ? '收起' : '展开'}${name}`,
  mermaidDiagram: 'Mermaid 图表',
  mermaidDiagramControls: 'Mermaid 图表控制',
  mermaidGenerating: '正在生成图表…',
  mermaidIncomplete: '图表尚未完成',
  mermaidRetry: '重试',
  mermaidErrorDetails: '详情与源码',
  mermaidRendering: '正在渲染图表...',
  mermaidRenderFailed: '无法渲染 Mermaid 图表',
  mermaidLoadFailed: '图表组件加载失败。请重新加载页面恢复，正在运行的 Agent 会继续执行。',
  reloadPage: '重新加载页面',
  fileEditorLoadFailed: '编辑器加载失败，草稿已保留。请重新加载页面恢复，正在运行的 Agent 不会停止。',
  mermaidZoomIn: '放大',
  mermaidZoomOut: '缩小',
  mermaidPanMode: '切换平移模式',
  mermaidEnterFullscreen: '全屏查看图表',
  mermaidExitFullscreen: '退出全屏查看',
  mermaidResetView: '重置视图',
  mermaidActualSize: '原始尺寸（100%）',
  mermaidFitView: '适应窗口',
  mermaidFit: '适应',
  codeBlockCopy: '复制代码',
  codeBlockCopying: '复制中…',
  codeBlockCopied: '已复制',
  codeBlockCopiedCurrent: '已复制当前内容',
  codeBlockCopyFailed: '复制失败，请重试',
  codeBlockCopyUncertain: '无法确认复制结果，请重试',
  mermaidCopySource: '复制 Mermaid 源码',
  mermaidCopiedSource: '已复制 Mermaid 源码',
  fileDiff: '文件 Diff',
  diffInline: '上下对比',
  diffSideBySide: '左右对比',
  loadingDiff: '正在加载 Diff...',
  noFileDiff: '文件没有变化。',
  diffUnavailable: '这个文件没有可显示的 Diff 内容。',
  binaryDiffUnavailable: '二进制文件不能显示 Diff。',
  diffTooLarge: 'Diff 过大，无法显示。',
  deletedFileDiffOnly: '这个已删除文件只支持以 Diff 查看。',
  showGitBlame: '显示 Git Blame',
  hideGitBlame: '隐藏 Git Blame',
  gitBlameAnnotations: 'Git Blame 标注',
  gitBlameDetails: 'Git Blame 详情',
  filePath: '文件路径',
  editorFor: path => `${path} 的编辑器`,
  revealInExplorer: path => `在文件树中显示 ${path}`,
  previewFor: path => `${path} 的预览`,
  author: '作者',
  commit: '提交',
  date: '日期',
  line: '行',
  unknown: '未知',
  uncommitted: '未提交',
  closeBlameDetails: '关闭 Blame 详情',
  cut: '剪切',
  copy: '复制',
  paste: '粘贴',
  selectAll: '全选',
  annotateWithBlame: '用 Blame 标注',
  checkingBlameCapability: '正在检查 Blame 是否可用...',
  retryBlameCapability: 'Blame 检查失败，重试',
  hideBlame: '隐藏 Blame',
  openLineChangesWithPreviousRevision: '打开与上一版的行变化',
  openLineChangesWithWorkingFile: '打开与工作区文件的行变化',
  goToDefinition: '转到定义',
  findReferences: '查找引用',
  goToImplementation: '转到实现',
  callHierarchy: '调用层次结构',
  typeHierarchy: '类型层次结构',
  documentSymbols: '文档符号',
  workspaceSymbols: '工作区符号',
  incomingCalls: '传入调用',
  outgoingCalls: '传出调用',
  supertypes: '父类型',
  subtypes: '子类型',
  languageServerSavedFilesOnly: '语言能力使用上次保存的文件。',
  languageServerUnavailable: 'Language Server 不可用。',
  languageServerNoResults: '没有结果。',
  languageServerSearchPrompt: '输入符号名称以搜索当前 Project。',
  languageServerResultsTruncated: limit => `仅显示前 ${limit} 个结果，请缩小搜索范围。`,
  hierarchyRoot: '根节点',
  hierarchyNoChildren: '没有下一级。',
  hierarchyLoadingChildren: '正在加载下一级...',
  expandHierarchyNode: name => `展开 ${name}`,
  collapseHierarchyNode: name => `折叠 ${name}`,
  languageServerSearchSymbols: '搜索工作区符号',
  languageServerFeatureUnavailable: 'VS Code 没有为当前文件提供这项语言能力。',
  resizeLanguageServerPanel: '调整 Language Server 结果宽度',
  lineChanges: '行变化',
  loadingLineChanges: '正在加载行变化...',
  noLineChanges: '这一行没有可显示的变化。',
  closeLineChanges: '关闭行变化',
  close: '关闭',
  sessionNoticeDismissFailed: '未能关闭此提示，请重试。',
  closeFile: path => `关闭 ${path}`,
  closeOthers: '关闭其他',
  closeToRight: '关闭右侧',
  closeSaved: '关闭已保存',
  closeAll: '全部关闭',
  saveBeforeCloseTitle: nameOrCount => `是否保存对 ${nameOrCount} 的更改？`,
  saveBeforeCloseDescription: '如果不保存，你的更改将丢失。',
  dontSave: '不保存',
  loadingBlame: '正在加载 Blame...',
  blameUnsavedChanges: '保存或撤销修改后刷新 Blame。',
  blameDiffChanged: '文件已变化，请重新打开文件 Diff 后查看 Blame。',
  blameFileChanged: '磁盘上的文件已变化，请重新加载文件以刷新 Blame。',
  notGitRepository: '不是 Git 仓库。',
  noCommittedLines: '没有已提交行。',
  cursorPosition: (line, column) => `第 ${line} 行，第 ${column} 列`,
  editorErrorCount: count => `错误 ${count}`,
  editorWarningCount: count => `警告 ${count}`,
  startMainAgent: '启动 Main Agent',
  startNewAgent: '启动新 Agent',
  loadingAgents: '正在加载 Agent...',
  agentListUnavailable: 'Agent 列表不可用。',
  noSupportedAgentsFound: '没有找到支持的 Agent。',
  resumePreviousMainAgent: '恢复上一个 Main Agent',
  codingAgents: '编程 Agent',
  otherAgents: 'Shell',
  workspace: '工作区：',
  workspaceRequired: '请输入工作区路径，或选择一个文件夹。',
  workspacePathPlaceholder: '/工作区/路径',
  chooseWorkspaceDirectory: '选择工作区目录',
  workspaceDirectoryBrowserFailed: '无法读取这个目录。',
  workspaceDirectoryBrowserHostHint: '浏览 Farming Host 上的目录。',
  workspaceDirectoryBrowserGo: '转到目录',
  workspaceDirectoryBrowserParent: '上级目录',
  workspaceDirectoryBrowserEmpty: '没有子目录。',
  workspaceDirectoryBrowserTruncated: '仅显示前 500 个目录，请输入更具体的路径继续浏览。',
  workspaceDirectoryBrowserSelect: '选择此目录',
  workspaceMissingTitle: '创建这个工作区？',
  workspaceMissingDescription: '这个目录尚不存在。Farming 可以创建目录，并在其中启动 Agent。',
  workspaceCreateAndStart: '创建并启动',
  workspaceCreating: '正在创建…',
  workspaceCreateFailedTitle: '无法创建工作区',
  workspaceCreateForbiddenDescription: 'Farming 没有权限创建这个目录。请选择其他位置，或调整父目录权限。',
  workspaceCreateFailedDescription: 'Farming 无法创建这个目录。请检查路径后重试。',
  returnToWorkspace: '修改路径',
  recentWorkspacesLower: '最近工作区',
  starting: '正在启动…',
  start: '启动',
  back: '返回',
  backToAgent: '返回 Agent',
  showAgentSidePanel: '在右侧显示 Agent',
  hideAgentSidePanel: '关闭右侧 Agent',
  goBack: '后退',
  goForward: '前进',
  backendConnecting: '加载中…',
  backendActionPending: '正在重新连接，这次操作尚未发送。',
  backendConnectionLost: '连接已中断，正在重新连接…',
  backendConnectionUnavailable: '暂时无法连接，请检查连接后刷新重试。',
  backendBusinessRecovering: '正在同步工作区状态…',
  backendBusinessUnavailable: '暂未获取到工作区状态，正在等待更新…',
}

export function codeCopyForLanguage(language: UiLanguage): CodeCopy {
  return language === 'zh' ? ZH_COPY : EN_COPY
}
