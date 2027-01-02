#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run as runIsolated, executeLane, isTcpPortAvailable } from './run-playwright-isolated-lanes.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultLaneTimeoutMs = 180_000;
const mobileLaneTimeoutMs = 300_000;
const definitions = [
  ['updates', 'release:fast-screen:updates'],
  ['file-viewers', 'release:fast-screen:file-viewers'],
  ['onboarding', 'release:fast-screen:onboarding'],
  ['pet-reminders', 'release:fast-screen:pet-reminders'],
  ['math', 'release:fast-screen:math'],
  ['workspace', 'release:fast-screen:workspace'],
  ['touch-files', 'release:fast-screen:touch-files'],
  ['markdown-preview', 'release:fast-screen:markdown-preview'],
  ['file-blame', 'release:fast-screen:file-blame'],
  ['native-acp', 'release:fast-screen:native-acp'],
  ['mobile-files', 'release:fast-screen:mobile'],
  ['mobile-auth', 'release:fast-screen:mobile-auth'],
  ['composer', 'release:fast-screen:composer'],
  ['interaction', 'release:fast-screen:interaction'],
  ['permissions', 'release:fast-screen:permissions'],
  ['mobile-menus', 'release:fast-screen:mobile-menus'],
  ['ui-contract-oracles', 'release:fast-screen:ui-contract-oracles'],
  ['crt-markdown', 'release:fast-screen:crt-markdown'],
  ['agy-children', 'release:fast-screen:agy-children'],
  ['language-server', 'release:fast-screen:language-server'],
  ['sidebar', 'release:fast-screen:sidebar-mobile'],
  ['mobile-audit', 'release:fast-screen:mobile-audit'],
  ['sticky-runway', 'release:fast-screen:sticky-runway'],
  ['communication', 'release:fast-screen:communication'],
  ['ui-boundaries', 'release:fast-screen:ui-boundaries'],
  ['mobile-viewport', 'release:fast-screen:mobile-viewport'],
  ['identity-files', 'release:fast-screen:identity-files'],
  ['wire-state', 'release:fast-screen:wire-state'],
  ['computer-resource', 'release:fast-screen:computer-resource'],
  ['browser-activity', 'release:fast-screen:browser-activity'],
  ['conversation-images', 'release:fast-screen:conversation-images'],
  ['delegation', 'release:fast-screen:delegation'],
  ['structured-composer', 'release:fast-screen:structured-composer'],
  ['quoted-side', 'release:fast-screen:quoted-side'],
  ['dynamic-pinning', 'release:fast-screen:dynamic-pinning'],
  ['agent-opening', 'release:fast-screen:agent-opening'],
  ['rich-content', 'release:fast-screen:rich-content'],
  ['path-navigation', 'release:fast-screen:path-navigation'],
  ['model-isolation', 'release:fast-screen:model-isolation'],
  ['search-checkpoints', 'release:fast-screen:search-checkpoints'],
  ['kanban', 'release:fast-screen:kanban'],
  ['kanban-auth', 'release:fast-screen:kanban-auth'],
  ['harness', 'release:fast-screen:harness'],
  ['session-curation', 'release:fast-screen:session-curation'],
  ['history-projects', 'release:fast-screen:history-projects'],
  ['usage', 'release:fast-screen:usage'],
  ['review', 'release:fast-screen:review'],
  ['review-responsive', 'release:fast-screen:review-responsive'],
  ['background-work', 'release:fast-screen:background-work'],
  ['outbox', 'release:fast-screen:outbox'],
  ['media-html-preview', 'release:fast-screen:media-html-preview'],
  ['agent-ordering', 'release:fast-screen:agent-ordering'],
  ['desktop-app-mode', 'release:fast-screen:desktop-app-mode'],
  ['task-progress', 'release:fast-screen:task-progress'],
  ['agent-lifecycle-ui', 'release:fast-screen:agent-lifecycle-ui'],
  ['launch-homes', 'release:fast-screen:launch-homes'],
  ['pet-star-prompt', 'release:fast-screen:pet-star-prompt'],
];
export function selectBrowserScreen(files) {
  const selected = new Set();
  const unmapped = [];
  for (const filename of files) {
    let mapped = false;
    const select = names => { mapped = true; names.forEach(name => selected.add(name)); };
    if (['backend/local-session-engine.cts', 'backend/native-pty-host.cts',
      'backend/native-pty-host-client.cts', 'backend/tests/test-native-pty-host-backpressure.ts',
      'backend/config-process-ownership.cts', 'backend/tests/test-native-pty-process-ownership.ts',
      'backend/tests/test-native-pty-generation-lock.ts',
      'backend/agent-manager.cts', 'backend/tests/test-agent-env.ts',
      'src/lib/terminal-output.ts', 'tests/terminal-output-lifecycle.test.ts'].includes(filename)) {
      select(['interaction', 'crt-markdown']);
    }
    if (['src/components/code/AgentHomesSettingsPanel.tsx', 'tests/e2e/update-settings.spec.ts',
      'src/components/code/pet/FarmingPet.tsx', 'src/lib/pet/intents.ts', 'src/styles/pet.css'].includes(filename)) select(['updates']);
    if (['tests/e2e/file-viewer-types.spec.ts', 'tests/e2e/fixtures/icosahedron.blend',
      'src/components/files/FileEditorPreviewPanel.tsx', 'src/components/files/FileEditorBlendPreview.tsx',
      'src/workers/blend-preview.worker.ts', 'backend/workspace-file-router.cts', 'backend/workspace-file-service.cts'].includes(filename)) select(['file-viewers']);
    if (['tests/e2e/onboarding-report-fixes.spec.ts', 'src/components/code/acp/AcpAuthenticationCard.tsx',
      'shared/agent-state-wire.ts', 'tests/e2e/fixtures.ts'].includes(filename)) select(['onboarding']);
    if (/^extensions\/browser\/(?:backend\/|bin\/farming-browser$)/.test(filename)
      || ['extensions/browser/frontend/BrowserViewer.tsx', 'tests/e2e/browser-resources.spec.ts',
        'tests/e2e/resource-agent-activity-side-panel.spec.ts',
        'tests/e2e/internal/real-browser-agent-use.spec.ts'].includes(filename)) select(['browser-activity']);
    if (['src/components/code/AgentTranscriptPane.tsx', 'src/lib/remark-chinese-strong.ts', 'src/styles/markdown.css',
      'src/styles/transcript.css', 'src/components/code/transcript-images.ts', 'tests/e2e/acp-human-cases.spec.ts',
      'tests/e2e/markdown-chinese-strong.spec.ts'].includes(filename)) select(['conversation-images']);
    if (['shared/agent-state-semantics.js', 'shared/agent-state-semantics.ts',
      'tests/e2e/agent-read-state.spec.ts'].includes(filename)) select(['wire-state', 'communication']);
    if (filename === 'src/components/InputDialog.tsx'
      || filename.startsWith('tests/e2e/agent-home-defaults.spec.ts-snapshots/')) select(['model-isolation']);
    if (['shared/agent-state-wire.js', 'shared/agent-state-wire.ts'].includes(filename)) select(['wire-state']);
    if (/^backend\/agent-delegation(?:-runtime|-store)?\.cts$/.test(filename)
      || ['src/components/code/CollaborationAgentIcon.tsx', 'src/components/code/DelegatedAgentIcon.tsx',
        'src/components/code/agent-selection.ts',
        'tests/e2e/agent-delegation.spec.ts'].includes(filename)) select(['delegation']);
    if (filename === 'src/lib/format.ts') select(['interaction', 'agent-opening']);
    if (['tests/e2e/pet-rest-reminder.spec.ts', 'src/styles/pet.css'].includes(filename)) select(['pet-reminders']);
    if (['src/lib/remark-latex-delimiters.ts', 'tests/e2e/markdown-math-layout.spec.ts'].includes(filename)) select(['math', 'crt-markdown']);
    if (['tests/e2e/file-auto-refresh.spec.ts', 'tests/e2e/file-tree-pagination.spec.ts', 'tests/e2e/project-files-performance.spec.ts',
      'src/hooks/useWorkspaceFiles.ts', 'src/lib/workspace-files.ts', 'src/components/files/ProjectFilesSection.tsx',
      'backend/workspace-file-service.cts'].includes(filename)) select(['workspace']);
    if (['src/components/files/FileEditorMarkdownPreview.tsx', 'src/components/files/MarkdownOutline.tsx',
      'src/lib/large-markdown-sections.ts', 'src/lib/reading-anchor.ts', 'src/styles/markdown-outline.css',
      'tests/e2e/file-markdown-preview.spec.ts', 'tests/e2e/mobile-interaction.spec.ts'].includes(filename)) select(['markdown-preview']);
    if (/^src\/components\/files\/|^src\/lib\/(workspace-|file-editor-diff-preference\.ts$)|^src\/components\/code\/useWorkspaceSurfaceController\.ts$|^src\/styles\/(file-|files\.css$|git-history\.css$|search\.css$)|^tests\/e2e\/(file-|global-file-search|iphone-mobile-layout|mobile-files|mobile-human-story)/.test(filename)) {
      select(['touch-files', 'mobile-files', 'mobile-auth']);
    }
    if (/^extensions\/language-server\/|^src\/styles\/language-server\.css$|^shared\/workspace-request-scheduling\.|^tests\/e2e\/(lsp-|file-editor-diagnostics)/.test(filename)) select(['language-server']);
    if (['shared/workspace-blame.ts', 'tests/e2e/file-blame.spec.ts'].includes(filename)) select(['file-blame']);
    if (/^(?:backend\/tests\/test-acp-(?:native-steering|provider-status)\.ts|tests\/e2e\/acp-native-integration\.spec\.ts|shared\/acp-native-terminal\.[jt]s)$/.test(filename)) select(['native-acp']);
    if (/^src\/components\/code\/.*[Cc]omposer|^src\/lib\/composer-|^src\/styles\/composer|^tests\/e2e\/(?:composer-.*|mobile-composer|desktop-responsive-input|text-selection)\.spec\.ts(?:$|-snapshots\/)|^tests\/e2e\/composer-test-input\.ts$/.test(filename)) select(['composer']);
    if (/^src\/components\/code\/(acp\/|.*[Cc]hat|.*[Tt]ranscript|AgentWorkPane\.tsx$)|^(backend|shared)\/(acp|interaction-performance\.)|^backend\/control-api\.cts|^src\/components\/CodeWorkspace\.|^src\/styles\/(chat|transcript)|^tests\/e2e\/(acp-|chat-|agent-handoff|terminal-state-protocol|related-(session|history)|ui-interaction-layer)/.test(filename)) select(['interaction']);
    if (filename === 'src/lib/agent-live-state.ts') select(['interaction', 'sidebar']);
    if (/^src\/.*(auth|sharing|access)|^backend\/.*(auth|sharing|access-control|read-only-access)|^frontend\/runtime-paths\.(js|ts)$|^src\/(lib\/base-path\.ts|main\.tsx|components\/code\/ShareQrButton\.tsx|styles\/share\.css)$|^tests\/e2e\/(mobile-auth-readonly|read-only-chat-rejection|share-qr|share-short-link)/.test(filename)) select(['mobile-auth']);
    if (/^src\/.*[Ss]idebar|^src\/styles\/sidebar|^tests\/e2e\/sidebar-/.test(filename)) select(['sidebar']);
    if (['src/components/code/CodeSidebar.tsx', 'src/styles/sidebar.css',
      'tests/e2e/mobile-visual-acceptance.spec.ts', 'tests/e2e/agent-row-responsive.spec.ts'].includes(filename)) select(['mobile-audit']);
    if (['src/components/code/AgentTranscriptPane.tsx', 'src/lib/transcript-reading-anchor.ts', 'src/styles/transcript.css',
      'tests/e2e/acp-sticky-turn-prompt.spec.ts'].includes(filename)) select(['sticky-runway']);
    if (/^extensions\/a2a\/|^shared\/agent-communication\.|^src\/components\/code\/(CodeMainArea|PluginsPanel|copy|related-session-navigation)\.|^src\/styles\/plugin\.css$|^tests\/e2e\/(a2a-plugin|acp-peer-messages|shared-config-plugin)\.spec\.ts$/.test(filename)) select(['communication']);
    if (['src/components/code/MobileShareSheet.tsx', 'tests/e2e/mobile-navigation-modal.spec.ts',
      'tests/e2e/sidebar-focus-appearance.spec.ts', 'src/styles/sidebar.css'].includes(filename)) select(['ui-boundaries']);
    if (['src/components/code/MobileUnreadNavigation.tsx', 'src/components/code/mobile-unread-navigation.ts',
      'src/components/CodeWorkspace.tsx', 'src/components/code/AgentTranscriptPane.tsx',
      'src/styles/agent-list.css', 'src/styles/terminal.css', 'src/styles/main.css',
      'tests/e2e/mobile-unread-navigation.spec.ts'].includes(filename)) select(['mobile-viewport']);
    if (['tests/e2e/project-subdirectory-scope.spec.ts', 'tests/e2e/transcript-file-links.spec.ts'].includes(filename)) select(['identity-files']);
    if (['shared/browser-protocol.ts', 'shared/browser-protocol.js', 'frontend/agent-state-bridge.js',
      'tests/e2e/crt-agent-state-protocol.spec.ts'].includes(filename)) select(['wire-state']);
    if (/^extensions\/computer\/(backend\/(computer-(?:resource-manager|constants|driver-runtime)\.cts|cua-tools\.json|isolated-browser-provider\.cts)|bin\/farming-computer)$/.test(filename)
      || filename === 'tests/e2e/computer-resources.spec.ts') select(['computer-resource']);
    if (/^extensions\/(browser\/frontend\/(BrowserSidebarPortals\.tsx|browser\.css)|computer\/frontend\/(ComputerSection\.tsx|computer\.css))$|^tests\/e2e\/(browser-resources|computer-extension-visibility|resource-agent-activity-side-panel|resource-surface-hierarchy)\.spec\.ts$/.test(filename)) select(['computer-resource', 'sidebar']);
    if (['src/components/code/BrowserTabStatus.tsx', 'src/components/code/browser-tab-status.ts',
      'tests/e2e/browser-tab-status.spec.ts', 'index.html'].includes(filename)) select(['ui-boundaries']);
    if (/^shared\/(?:composer-document|agent-goal)\.|^src\/components\/code\/(ComposerRichInput|ComposerDocumentContent|composer-document-editor|composer-input-element|AgentActivityDock|AgentGoalDialog)\.|^tests\/e2e\/(composer-rich-document|acp-goal(?:-controls)?)\.spec\.ts$/.test(filename)) select(['structured-composer']);
    if (/^src\/components\/code\/(QuotedContextCard|SubagentBody|SubagentPreparation|useSubagentOpening)\.|^tests\/e2e\/quoted-side-flow\.spec\.ts$/.test(filename)) select(['quoted-side']);
    if (['src/hooks/useWebSocket.ts', 'src/types/messages.ts'].includes(filename)) select(['interaction', 'wire-state', 'quoted-side']);
    if (['src/lib/dynamic-pinning.ts', 'tests/e2e/dynamic-pinning.spec.ts', 'src/lib/agent-live-state.ts',
      'shared/agent-state-semantics.ts', 'shared/agent-state-semantics.js',
      'src/components/code/CodeSidebar.tsx'].includes(filename)) select(['dynamic-pinning']);
    if (filename.startsWith('tests/e2e/agent-opening-flow.spec.ts-snapshots/') || ['src/components/code/AgentOpeningPane.tsx', 'src/components/code/useAgentOpeningController.ts',
      'tests/e2e/agent-opening-flow.spec.ts'].includes(filename)) select(['agent-opening']);
    if (['src/components/code/NativeRelatedRows.tsx', 'src/components/code/RelatedSessionPanel.tsx',
      'src/components/code/related-session-status.ts', 'tests/e2e/native-related-sessions.spec.ts'].includes(filename)) select(['interaction', 'agy-children']);
    if (['src/components/files/FileEditorMarkdownPreview.tsx', 'src/components/ContentViewerDialog.tsx', 'src/lib/mermaid-renderer.ts',
      'tests/e2e/mermaid-streaming-stability.spec.ts', 'tests/e2e/rich-content-viewer.spec.ts'].includes(filename)) select(['rich-content']);
    if (['src/lib/transcript-file-links.ts', 'src/lib/workspace-open-files.ts',
      'tests/e2e/path-link-navigation.spec.ts'].includes(filename)) select(['identity-files', 'path-navigation']);
    if (['src/components/code/CodeSidebar.tsx', 'src/components/code/workspace-derived.ts',
      'tests/e2e/file-editor-reveal.spec.ts', 'tests/e2e/external-file-project.spec.ts',
      'tests/e2e/terminal-regression-matrix.spec.ts'].includes(filename)) select(['path-navigation']);
    if (['src/components/code/model.ts', 'src/components/code/ModelMatrixPicker.tsx', 'src/components/code/useCodexModelCatalog.ts', 'tests/e2e/model-matrix.spec.ts',
      'backend/tests/fixtures/fake-acp-agent.mts', 'tests/e2e/agent-home-defaults.spec.ts'].includes(filename)) select(['model-isolation']);
    // The separate live-provider composite remains mandatory for this case;
    // the early deterministic screen exercises its shared interaction owners.
    if (['tests/e2e/internal/real-codex-release-case.spec.ts', 'tests/e2e/internal/release-model-profile.ts',
      'tests/e2e/internal/codex-startup-readiness.ts'].includes(filename)) select(['interaction', 'wire-state']);
    if (/^tests\/e2e\/(backend-connection-status|mermaid-module-recovery|background-chat-continuity)\.spec\.ts$/.test(filename)) select(['interaction']);
    if (['src/hooks/useInteractionLayer.ts', 'src/lib/interaction-history.ts', 'src/lib/interaction-layer.ts',
      'src/lib/terminal-session-interaction.ts', 'src/components/review/ReviewPage.tsx', 'src/lib/review/api.ts'].includes(filename)) select(['interaction', 'ui-boundaries']);
    if (/^src\/(components\/(CodeSelect\.css|code\/(AgentHomesSettingsPanel\.tsx|navigation-highlight\.ts))|styles\/(code-style-sources\.ts|empty\.css|history\.css|navigation-states\.css|pet\.css|review\.css|settings\.css|ui-design\.css|usage\.css))$|^tests\/e2e\/(agent-plugins|desktop-responsive-navigation|display-flows|highlight-protocol|mobile-interaction|multi-agent-state-gallery|navigation-highlight|plugin-style-ownership|settings-focus|ui-design-protocol)\.spec\.ts$/.test(filename)) select(['ui-contract-oracles', 'ui-boundaries']);
    if (filename === 'tests/e2e/quote-selection.spec.ts') select(['quoted-side', 'interaction']);
    if (['backend/provider-adapters.cts', 'tests/e2e/default-agent-permissions.spec.ts',
      'tests/e2e/fixtures/pi'].includes(filename)) select(['permissions']);
    if (['frontend/skins/crt/app.ts', 'frontend/skins/crt/app.js', 'frontend/skins/crt/app.types.d.ts',
      'frontend/skins/crt/index.html', 'frontend/skins/crt/app-terminal.types.d.ts', 'src/crt-markdown-renderer.tsx',
      'tests/e2e/crt-markdown.spec.ts', 'tests/e2e/skin-switching.spec.ts',
      'tests/e2e/workspace-directory-creation.spec.ts',
      'tests/e2e/terminal-cross-skin-recovery.spec.ts'].includes(filename)) select(['crt-markdown']);
    if (['tests/e2e/additional-user-scenarios.spec.ts', 'tests/e2e/dark-mode-skin.spec.ts',
      'tests/e2e/mobile-human-story.spec.ts'].includes(filename)) select(['ui-contract-oracles']);
    if (['shared/appearance-themes.json', 'src/styles/tokens.css', 'src/components/code/CodeOverlays.tsx',
      'src/components/code/menu-model.ts', 'src/components/code/useWorkspaceContextMenu.ts', 'src/components/code/capabilities.ts',
      'tests/e2e/iphone-mobile-layout.spec.ts'].includes(filename)) select(['mobile-menus']);
    if (['backend/agy-related-sessions.cts', 'backend/acp/packaged-agy-acp.cts',
      'tests/e2e/agy-related-sessions.spec.ts'].includes(filename)) select(['agy-children']);
    if (['src/components/code/SearchPanel.tsx', 'src/components/code/HistoryPanel.tsx',
      'src/components/code/CodeContentSearchDialog.tsx', 'src/components/code/useGlobalWorkspaceFileSearch.ts',
      'src/components/code/AgentTurnCheckpointModal.tsx', 'src/lib/turn-checkpoints.ts',
      'tests/e2e/search-index-and-fts5.spec.ts', 'tests/e2e/content-search-and-checkpoints.spec.ts',
      'tests/e2e/global-directory-search.spec.ts'].includes(filename)) select(['search-checkpoints']);
    if (filename === 'src/components/code/types.ts') select(['search-checkpoints', 'interaction']);
    if (/^src\/(components\/kanban\/|lib\/kanban\/|styles\/kanban\.css$)|^shared\/kanban(?:-boards|-guides|-reader-location)?\.(ts|js)$|^backend\/kanban-.*\.cts$|^backend\/data\/kanban\/harness\/|^tests\/e2e\/kanban\.spec\.ts$/.test(filename)) select(['kanban', 'kanban-auth']);
    if (/^(backend\/harness-|shared\/(harness-loop|session-archive)\.|src\/components\/(kanban\/(KanbanGuides|KanbanHarnessEvolution)\.tsx|harness\/)|src\/styles\/harness-workbench\.css$|tests\/e2e\/harness-loop\.spec\.ts$)/.test(filename)) select(['harness']);
    if (/^backend\/agent-session-(inventory|router)\.cts$/.test(filename)) select(['session-curation', 'history-projects']);
    if (/^shared\/session-curation\.|^src\/components\/code\/(HistorySessionPreviewPane|SessionCurationBar|SessionTags|agent-session-inventory|useAgentSessionInventoryController)\.|^tests\/e2e\/history-session-preview\.spec\.ts$/.test(filename)) select(['session-curation']);
    if (/^shared\/provider-session-identity\.(ts|js)$|^src\/components\/code\/HistoryPanel\.tsx$|^src\/lib\/shared-now\.ts$|^tests\/e2e\/history-projects\.spec\.ts$/.test(filename)) select(['history-projects']);
    if (/^frontend\/skins\/crt\/billing-controller\.|^src\/components\/code\/(UsagePanel|QuotaStrip)\.tsx$|^src\/lib\/shared-now\.ts$|^tests\/e2e\/usage-statistics\.spec\.ts$/.test(filename)) select(['usage']);
    if (filename === 'src/components/code/agent-row-state.ts') select(['sidebar', 'background-work']);
    if (/^src\/(components\/review\/|lib\/review\/|styles\/review\.css$)|^tests\/e2e\/review(?:-selection|-isolation)?\.spec\.ts$/.test(filename)) select(['review', 'review-responsive']);
    if (/^tests\/e2e\/review-responsive\.spec\.ts(?:$|-snapshots\/)/.test(filename)) select(['review-responsive']);
    if (['src/App.tsx', 'src/components/IconGlyphs.tsx'].includes(filename)) select(['kanban', 'interaction', 'background-work']);
    if (filename === 'src/components/markdown/MarkdownSurface.tsx') select(['kanban', 'rich-content']);
    if (filename === 'src/styles/markdown.css') select(['markdown-preview', 'rich-content', 'session-curation']);
    if (['src/styles/tokens.css', 'src/styles/ui-design.css'].includes(filename)) select(['kanban', 'review-responsive']);
    if (/^shared\/chat-turn-state\.(ts|js)$|^backend\/(?:acp-background-commands|agy-background-task-control|agy-background-task-reader)\.cts$|^tests\/e2e\/(?:acp-command-activity|agent-completion-notifications)\.spec\.ts$|^tests\/e2e\/internal\/real-agy-background-stop\.spec\.ts$/.test(filename)) select(['background-work', 'agy-children']);
    if (filename === 'src/types/agent.ts') select(['background-work', 'wire-state']);
    if (['src/components/code/acp/TranscriptOutbox.tsx', 'src/components/code/useComposerFollowUpController.ts',
      'tests/e2e/composer-outbox.spec.ts', 'tests/e2e/visual-regression.spec.ts'].includes(filename)) select(['outbox']);
    if (/^shared\/playable-media\.(ts|js)$/.test(filename)
      || ['src/components/AudioFileCard.tsx', 'src/components/MediaPlayer.tsx', 'src/hooks/useWorkspaceMedia.ts',
        'tests/e2e/html-preview.spec.ts'].includes(filename)) select(['media-html-preview']);
    if (['src/components/code/useAgentReorder.ts', 'tests/e2e/agent-ordering.spec.ts'].includes(filename)) select(['agent-ordering']);
    if (['src/components/code/AgentStatusIndicator.tsx'].includes(filename)) select(['sidebar', 'background-work', 'agy-children']);
    if (['src/hooks/useAgentCompletionNotifications.ts'].includes(filename)) select(['background-work']);
    if (['src/components/AgentTerminalPane.tsx', 'src/lib/terminal-session-client.ts',
      'src/lib/terminal-session-replication.ts'].includes(filename)) select(['interaction', 'mobile-auth']);
    if (['shared/desktop-contract.ts', 'src/components/DesktopConnectionsPanel.tsx',
      'tests/e2e/app-mode.spec.ts'].includes(filename)) select(['desktop-app-mode']);
    if (['tests/e2e/agent-task-progress.spec.ts'].includes(filename)) select(['task-progress']);
    if (['src/components/code/project-removal.ts', 'src/components/code/useMainPageSessionMembershipController.ts',
      'src/lib/main-page-session-mutations.ts', 'tests/e2e/agent-removal-selection.spec.ts',
      'tests/e2e/agent-follow-up.spec.ts'].includes(filename)) select(['agent-lifecycle-ui']);
    if (['src/components/code/agent-launch-options.ts', 'shared/model-proxy.ts',
      'shared/model-proxy.js'].includes(filename)) select(['launch-homes']);
    if (['src/lib/pet/star-prompt.ts', 'tests/e2e/pet-star-prompt.spec.ts'].includes(filename)) select(['pet-star-prompt']);
    if (!mapped && /^(src|frontend|extensions|shared)\/|^tests\/e2e\//.test(filename)) unmapped.push(filename);
  }
  return {
    files, lanes: definitions.filter(([name]) => selected.has(name)).map(([name, script]) => ({
      name, script, ...(name === 'mobile-files' ? { timeoutMs: mobileLaneTimeoutMs } : {}),
    })),
    unmapped, maxParallel: 2, laneTimeoutMs: defaultLaneTimeoutMs,
    scope: 'Early changed-area screen; full final exact-SHA CI remains required.',
    timingRisk: selected.size > 4 ? 'More than four selected lanes require a bounded queue; this screen may exceed three minutes.' : null,
    omissionReason: selected.size === 0 && unmapped.length === 0 ? 'No mapped browser input selected a lane; metadata and other backend inputs still require their owning checks.' : null,
  };
}
export function readChanges(base, root = repoRoot) {
  if (!base || base.startsWith('-') || base.includes('\0')) throw new Error('--base requires a commit or ref');
  const git = args => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 10_000 });
  const resolvedBase = git(['rev-parse', '--verify', `${base}^{commit}`]).trim();
  const tracked = git(['diff', '--name-only', '-z', resolvedBase, '--']).split('\0').filter(Boolean);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z', '--', 'backend', 'src', 'frontend', 'extensions', 'shared', 'tests']).split('\0').filter(Boolean);
  return { resolvedBase, files: [...new Set([...tracked, ...untracked])].sort() };
}
export function parseBrowserArgs(args) {
  let base;
  let plan = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--base') base = args[++i];
    else if (args[i] === '--plan') plan = true;
    else throw new Error(`Unknown option: ${args[i]}`);
  }
  if (!base || base.startsWith('-')) throw new Error('Usage: run-release-browser-screen.mjs --base COMMIT_OR_REF [--plan]');
  return { base, plan };
}
export function laneCommand(script) {
  const timeoutMs = script === 'release:fast-screen:mobile' ? mobileLaneTimeoutMs : defaultLaneTimeoutMs;
  return { command: process.platform === 'win32' ? 'npm.cmd' : 'npm',
    args: ['run', script, '--', '--workers=1', '--retries=0', `--global-timeout=${timeoutMs}`, '--max-failures=1', '--reporter=line'],
    env: { FARMING_E2E_REAL_CODEX: '0', FARMING_PLAYWRIGHT_INTERNAL: '0',
      FARMING_PLAYWRIGHT_AUTH: ['release:fast-screen:mobile-auth', 'release:fast-screen:kanban-auth'].includes(script) ? '1' : '0' } };
}
async function availablePortRange(count, available) {
  for (let first = 43100; first < 43200; first += count) {
    if ((await Promise.all(Array.from({ length: count }, (_, i) => available(first + i)))).every(Boolean)) return first;
  }
  throw new Error('No available isolated browser-screen port range');
}
export async function runBrowserScreen(args = process.argv.slice(2), dependencies = {}) {
  const startedAt = Date.now();
  const options = parseBrowserArgs(args);
  const changes = (dependencies.readChanges ?? readChanges)(options.base);
  const plan = { base: changes.resolvedBase, ...selectBrowserScreen(changes.files) };
  const write = dependencies.write ?? (value => console.log(JSON.stringify(value, null, 2)));
  if (options.plan) { write({ ...plan, commands: plan.lanes.map(lane => ({ name: lane.name, ...laneCommand(lane.script) })) }); return 0; }
  if (plan.unmapped.length) {
    write({ ...plan, status: 'blocked', reason: 'Unmapped browser inputs require an explicit owning focused scenario; no build or lane was started.' });
    return 1;
  }
  if (!plan.lanes.length) { write({ ...plan, status: 'not-selected', elapsedMs: Date.now() - startedAt }); return 0; }
  const basePort = await availablePortRange(plan.lanes.length, dependencies.isTcpPortAvailable ?? isTcpPortAvailable);
  const receipts = [];
  let code = 1;
  let failure;
  try {
    code = await (dependencies.runIsolated ?? runIsolated)(['--project', 'chromium', '--lanes', String(plan.lanes.length), '--retain-evidence'], {
      ...dependencies.isolated,
      env: { ...process.env, FARMING_PLAYWRIGHT_PORT_BASE: String(basePort) },
      // The full changed-area set shares native PTY, fake-provider and
      // authoritative inventory work. Four concurrent Servers can reset an
      // otherwise isolated lane request before its bounded test timeout.
      laneConcurrency: 2,
      createLaneCommand: ({ laneIndex }) => laneCommand(plan.lanes[laneIndex - 1].script),
      executeLane: async parameters => {
        const started = Date.now();
        let result = 1;
        try { result = await (dependencies.executeLane ?? executeLane)(parameters); return result; }
        finally { receipts.push({ name: plan.lanes[parameters.lane.laneIndex - 1].name, code: result,
          elapsedMs: Date.now() - started, port: parameters.lane.env.FARMING_PLAYWRIGHT_PORT,
          evidenceDirectory: parameters.lane.laneRoot }); }
      },
    });
  } catch (error) { failure = error instanceof Error ? error.message : String(error); }
  write({ ...plan, status: code === 0 ? 'green' : 'failed', elapsedMs: Date.now() - startedAt, receipts, ...(failure ? { failure } : {}) });
  return code;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runBrowserScreen().then(code => { process.exitCode = code; }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
