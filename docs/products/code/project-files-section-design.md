# Project Files Design

> Chinese version: [project-files-section-design.zh_cn.md](./project-files-section-design.zh_cn.md)

Files supports inspection and light editing while supervising Agents. It is not
a second IDE. This document owns product boundaries; the
[Workspace File State Model](workspace-file-state-model.md) owns versions,
working-copy consistency and mutation recovery, and the
[Workspace Transport Protocol](workspace-transport-protocol.md) owns delivery,
cancellation and large-content limits.

## Ownership And Placement

| Owner | Responsibility |
| --- | --- |
| Project composition | Persisted workspace membership, Agents, Open Editors, Files, Changes and History; one sidebar scroll surface |
| Explorer | Expansion, focus, selection, keyboard navigation and bounded row projection |
| Workspace backend | Authorized canonical paths, filesystem/Git truth, versions, bounded reads and mutation reconciliation |
| Editor and viewers | Drafts, tabs, reading position, conflicts and bounded previews |

A Project remains mounted when its last Agent/editor closes. Explicit removal
reconciles dependants in order: archive Agents, remove main-page session
memberships, close editors, then unmount. Failure stops subsequent stages and
keeps membership; retry rereads current state, without undoing completed cleanup
or blindly replaying an uncertain removal.

Agent creation and new workspace discovery establish membership before reporting
success. Concurrent discovery of the same absent Project shares one mount;
ordinary opens within a mounted Project do not remount it. An explicitly selected
repository subdirectory remains the Project boundary, even when Git operations
belong to its containing worktree. Git owns worktrees; Farming owns only their
membership and display order.

## Identity And Navigation

Files are identified by canonical workspace and relative path, independently of
Agent selection. A source-Agent association is navigation metadata, not file
ownership. URI boundaries encode/decode once; free-form terminal text cannot
reinterpret arbitrary whitespace as a path.

The Files context menu copies a file or directory path relative to its Project
or as an absolute path on the Farming host.

Absolute-path entry points share backend worktree resolution. A proven containing
worktree uses the normal Project path; files outside repositories use bounded
read-only global access. An external file has no invented Explorer target. Desktop
Reveal requires authoritative local-backend capability, not a hostname guess.
Global read-only access never mounts the filesystem root as a Project.
Shared file links wait for complete Project and Agent inventories before deciding
ownership; an inventory that stays unavailable ends in a bounded visible failure.

Every file-open entry point shares one navigation intent across Projects. Repeated
opens of the same pending file share its read and merge current viewing intent;
pinning is monotonic. A newer different-file intent invalidates the older one.
Only the current intent may mount its view, change focus or commit the main pane.
Late results may refresh data but cannot override newer navigation.

Loading the editor module has a 15-second deadline. A load failure stays inside
the file surface, preserves the working-copy draft and surrounding navigation,
and offers an explicit page reload. It never reloads automatically or replaces
the whole workspace with an error page. The loading textarea becomes read-only
on failure; it is not a supported substitute editor.

Selection, keyboard focus and active editor identity are separate. The Explorer
owns one selection surface; an active file cannot paint another selected row.
Reveal changes navigation without reopening the file or changing its draft.
A newer reveal or direct user interaction revokes earlier scroll work. Restored
view memory follows authoritative Project/Agent recovery and ignores stale targets.

Directory loads have absent/loading/loaded/failed states and are workspace-generation
fenced. Expansion is user-owned browser state: late reads cannot reopen a collapsed
directory. Restored expansion does not start I/O while Files is hidden. Compact
single-child chains remain depth-bounded and do not automatically cross symlinks.

## Working Copies And Mutations

The filesystem is authoritative. A working copy holds baseline, draft and revision;
saving one revision cannot mark a newer draft clean. Clean files adopt authoritative
external changes; dirty files preserve their draft and expose a conflict. Exact
open-file watches trigger bounded rereads, not a recursive Project watch.

Save/create/rename/move/delete validate authorized identity and expected version.
Conflicts require an explicit reload or overwrite choice. Uncertain mutations are
reconciled from disk or directory state without automatic replay. Farming does not
claim transactions over independent Agents, shells, editors or other instances.
The detailed state machine belongs to the linked file-state contract.

Clipboard actions retain exact file/model ownership. Cut removes text only after
confirmed clipboard success; a late completion cannot modify a replacement model.
Menus, dialogs and asynchronous capability reads lose publication rights on
navigation or dismissal.

## Search And Tree Context

Project search is scoped to the Project unless the user explicitly chooses a
directory. Global Search covers mounted non-Main Projects only. Results preserve
root and relative path, distinguish directories/files and duplicate basenames,
and expose bounded counts plus loading, incomplete and failure states. A name
match does not implicitly include all descendants. Selection never broadens to
an arbitrary filesystem or a fuzzy replacement.

Changing query/filter, closing Search or navigating elsewhere invalidates pending
opens. Only an exact, current successful read activates a file or directory;
failure keeps Search visible. Directory activation expands the existing tree and
never opens an arbitrary child, mounts a Project or resumes an Agent.

The Files header's ancestor context comes from visible tree position, not selection.
It is metadata in a stable header slot, not a duplicate sticky directory row, and
must not change geometry, expansion, search scope or scrolling. Search and context
share that slot explicitly; hover does not switch modes. Escape first dismisses
suggestions, then closes search; IME composition retains its Escape ownership.

Search uses the Farming-owned pinned native ripgrep path with one absolute deadline
across enumeration and matching. Cancellation reaches the subprocess. A missing or
invalid artifact fails explicitly instead of selecting another search implementation.
Directory structure loads independently of Git/ignore decoration, so decoration
failure cannot block tree navigation.

## Editor And Preview Boundaries

Every viewer shares authorized file identity, versioning and access. Source/preview
switching preserves the same working copy and per-file reading state. Clean preview
tabs are transient; pinned tabs remain pinned until explicit closure.

Text up to 2 MiB is fully editable; 2–10 MiB is fully read-only; larger text shows
only its first 10 MiB with explicit truncation. Large trees and Markdown previews
keep a bounded mounted viewport, not a full-document DOM. Width/theme changes
preserve reading anchors.

The Markdown outline uses the document title or filename to return to the top.
Each branch folds independently. The browser remembers folds per file. Wide
reading panes keep the right outline visible. When the outline sits above the
text, scrolling down hides it and scrolling up restores it in any orientation.
The mobile toolbar follows the same behavior even without an outline.
Hovering over the outline reveals a close button. Reopening the file shows the
outline again. Large previews navigate from the section index and mount only nearby rows.

Markdown supports safe GFM/math and bounded compatibility without rewriting source
or executing arbitrary HTML.

HTML files open in preview mode. The source limits above still apply when
switching to code. For truncated HTML up to 128 MiB the viewer separately reads
the authorized version as inert text, counting decoded bytes as they arrive.
Opening an asset session checks the file metadata without rereading the source.
Failed, stale or oversized reads
show an error instead of rendering a prefix. Switching files cancels the read.

In the web app, an owner's explicit Chat link to a saved Project HTML page
can run inline scripts in an opaque sandbox. This applies only to the selected
path and version. The existing scoped preview supplies local styles, images and
media. Local audio and video use byte ranges beyond the buffered asset size limit.
Same-origin access, external scripts, fetch, forms and top navigation
remain disabled.
An HTML link's fragment is kept separate from the path and source line anchors.
Fragment changes stay inside the frame. A user click on a Project HTML link
in the frame goes through the existing file opener with a new path and version.
Only links in that preview's scoped asset tree are eligible. Closing the frame
also closes its navigation channel. Native video fullscreen follows a user gesture.
File tree opens, inferred references, line links, external files, unsaved drafts,
restored views and read-only shares retain static preview with scoped assets.
Desktop retains its static HTML policy.
For a script-dependent video menu with a local JSON playlist, static preview
provides native controls without preloading any clip or executing the page.

Project owners can download an opened ZIP from its metadata panel. The click
starts a version-checked attachment stream. Opening the tab alone reads no
archive contents. Stale versions require reopening or refreshing the file.

Images, PDFs and binary content remain read-only. Chat, Markdown, file tabs and
scoped HTML previews stream local raster images at the original resolution
beyond the 8 MiB buffered preview limit. File tabs request the selected version.
SVG keeps its separate text and sandbox rules.

File tabs and Markdown embeds (`![alt](path)`) use the same audio card as Chat
and native controls for video. Both use byte-range requests (versioned when opened as a file). Opening or
rendering media does not start playback, and switching files stops playback.
Codec support depends on the browser.

Mounted Chat and Markdown images, audio and videos share the existing Project file
watch. Each unversioned Project path has one subscription entry regardless of
how often it appears. Open files take priority at the subscription limit.
The first acknowledgement records the disk version without fetching the media
again. A changed version after reconnection or a burst of writes invalidates
only that path and stops the old player. Unchanged paths keep their current player.
Interactive Project HTML joins this watch after a local video loads metadata.
Changing clips replaces the watched source. A replacement reloads only the
affected video, retaining the page, playback state and position when possible.
Static viewers do not run a monitoring script or preload playlist entries.
Unmounting the last consumer cancels pending refreshes and drops the entry.
Watch errors do not trigger retries or polling. File tabs retain their own
version checks. External URLs and global files never enter this watch.

The read-only `.blend` preview decodes supported Blender 5 meshes and curves in a worker.
It never runs Blender scripts. It limits the input to 128 MiB and decoded data
to 320 MiB. Oversized scenes can show an embedded thumbnail. This geometry
preview omits animation and does not reproduce Blender rendering.

Markdown also accepts `\(…\)` and `\[…\]` outside code.
Invalid or unsupported content stays explicit. Syntax diagnostics remain local; saved-file semantic analysis and
navigation belong to the [Language Server](language-server.md). Dirty drafts do
not present older disk-version semantic results as current.

Chat file references describe navigation targets, not current filesystem health.
Explicit Markdown file links (including `file:///` with `#L23` or `#L23-L30`)
and structured file references retain their link presentation once their target
is parsed. Chat, Markdown preview and Terminal links share exact-path navigation:
the backend's authorized read determines whether the target is a file or directory.
Files open in the viewer at the first cited line; directories expand in Files using
the returned canonical path, including Project roots and trailing slashes. Each new
navigation invalidates older pending results; failures cannot activate stale targets.
It never requests browser-local files. Missing or inaccessible explicit links produce
visible failure without repository search or substitution of a same-named file.
Terminal paths use the cwd recorded for their output line and a metadata-only
exact check; neither hovering nor opening a path starts repository search.
Unknown historical cwd stays unknown. Explicit word search is a separate action. A directory in another
mounted Project uses that Project. An owner opening an explicit directory link
outside mounted Projects mounts that exact directory through the normal Project
membership operation, then reveals the canonical target. Missing, unreadable
and filesystem-root targets never create membership; read-only shares cannot mount.
External URLs retain normal safe Markdown handling.

Decode explicit file links once, including file URLs. For inline code, prefer
a confirmed literal path such as `a%20b.txt` over the decoded `a b.txt` within
the same root. The displayed name and the editor target use the same path.
Inferred inline-code paths remain authored code until a bounded backend check
confirms the exact file is readable. The transcript owner deduplicates by root
and path, batches checks on the Workspace metadata lane, and retains bounded
confirmation evidence for its lifetime, including while inactive. Confirmation
only establishes a reference; it does not grant access or cache file contents.
There is no periodic refresh or demotion of confirmed references. Initial missing,
unauthorized, failed or incomplete checks leave the candidate unconfirmed; failure
is not evidence of absence. Re-entering the view may retry unconfirmed candidates.
Verification never delays text rendering or Agent output and never scans the repo.

Candidate transitions are queued → checking → confirmed or unconfirmed. Each
check has a timeout; cancellation releases work when the view becomes inactive.
A new Agent/workspace owner clears the cache and rejects late results. Opening
retains the backend access boundary regardless of reference state. Acceptance
covers slow/failed checks, no periodic flicker, returning to a confirmed reference,
missing files, permission failures, external-file share restrictions, cancellation,
owner replacement, and repeated citations in every appearance.

Spreadsheet previews are read-only, versioned workbook snapshots. Loading/refresh
owns cancellable fetch and Worker parse with bounded bytes, ZIP expansion and cells.
Replacement or close releases old work and rejects late results. Show formatted
values and missing formula-cache warnings without recalculation, macros or external
link refresh. Hidden sheets/rows/columns stay discoverable. Copy and Chat quotes
use the displayed selection with original sheet, coordinates and file version.

Directory/open-editor refresh and Git refresh have independent completion and error
states. Successful content stays usable while another area is pending or fails.
Repeated refresh joins in-flight work; retry after a failed refresh targets the
failed area. Git failures expose a local retry without reloading the directory.

## Git And Review

Git reads resolve the nearest authorized initialized repository. Submodules own
their changes, index and Review scope; parent gitlink changes remain separate.
Uninitialized submodules are labeled in the file tree and History repository
selector rather than shown as error alerts in Changes; a broken or unavailable
initialized repository or truncated/failed command never means a clean tree.
Read-only inspection does not write the Git index.

| Read | Consistency contract |
| --- | --- |
| Changes | Complete per-repository/category counts and bounded pages from an immutable inventory; no shared quota hiding categories |
| History | Captured HEAD, branch, tips and labels; continuation walks immutable commits rather than applying offsets to live refs |
| Blame | Immutable saved-file snapshot; annotations must match displayed line content, including exact historical sides of a diff |
| File Diff | Exact model pair; navigation follows computed changes and cannot override later user input |
| Review | Scoped comparison with its own identity; see [Review foundation](review-foundation.md) |

File Diff is one persisted browser preference across the editor. Turning it on
keeps eligible files in Diff across file/Project switches, pane remounts and reloads,
until explicitly turned off. Unsupported previews temporarily use their ordinary
viewer without clearing the preference. Explicit Diff opens enable it; ordinary
navigation and restored per-file requests do not override it. Each displayed file
owns a cancellable comparison read; late results cannot replace a newer file or
reopen a closed Diff. Sharing and restored surfaces describe the effective view.
The Diff button offers Off, Inline and Side-by-side in one shared menu. Layout is
an explicit persisted preference (initially Inline); resizing never changes it.
The editor's word-wrap toggle applies to both Diff sides, without refetching or
resetting change navigation. Read-only Diff does not reserve an empty glyph margin.

Cursors bind repository, scope and captured snapshot. Writes/watch events invalidate
relevant inventories, including in-flight captures. Expiry, eviction or restart
requires refresh, never mixed pages. Concurrent readers may share capture but
cannot cancel one another's work. A stale read has bounded recovery, then explicit
Retry. Dirty drafts suspend saved-file blame; superseded reads cannot publish.
Returning to a clean file restores its last matching annotations while the backend
checks the snapshot. A changed file, index or HEAD requires a new capture.
Within each displayed source version, up to five background shades order distinct
author timestamps from oldest (lightest) to newest (darkest). Uncommitted lines
keep their own treatment.

Worktree creation starts with a fresh name/source preview and rechecks availability
at admission. A durable request ID binds source, naming policy and starting commit.
Duplicate delivery joins the original operation. Default names allocate collision
suffixes; custom names are exact. Minimizing/closing observation does not cancel
admitted Git work. Success publishes the exact Project; failure preserves the
input; unknown outcome reconciles the original operation without replay.

Branch switching is separate from opening another worktree. It requires a fresh
proof of a clean exact main worktree, an existing local branch unused elsewhere,
and no active/unverifiable Agent work. The backend fences new input, settles prior
admissions and rechecks ownership, expected branch and HEAD. It never fetches,
stashes, creates a tracking branch or forces changes. A failed/uncertain switch
rereads branch truth before any deliberate retry.

## Visual And Interaction Rules

Use the shared [UI design](../../development/ui-design-protocol.md) and
[interaction](../../development/ui-interaction-protocol.md) owners. Files, Open
Editors and Changes share geometry and state treatment; no page-local variant
should encode the same state differently.

- File rows are 24px desktop / 28px compact, with an 8px depth step. Compact
  Project/Agent navigation retains 44px rows. File icons and folder chevrons use
  the same leading slot; indentation leaves readable labels at every depth.
- One Project scroller owns physical movement. Virtualization selects mounted
  rows without a second scroller or scroll-linked translation. Native scroll
  updates the mounted range before yielding to another frame, including after
  long main-thread tasks. Agent rows remain in normal flow. Project, Open Editors,
  and Files summary layers release together at their trailing boundary. Density changes retain
  row-relative reading position.
- Open Editors is a bounded list; appearance of its scrollbar cannot shift labels
  or actions. Files header actions retain stable slots; ancestor context cannot
  create a geometry feedback loop.
- Compact layouts keep primary save/source/conflict actions accessible and move
  secondary actions into the shared menu. Touch source views preserve native
  selection/copy and the same working-copy/conflict authority.
- Paper keeps tabs, breadcrumbs and editor on one continuous surface. Selection,
  menu focus and dirty/error states follow shared tokens in every appearance.

## Acceptance Criteria

Verify empty/multiple Projects, exact paths and symlinks, cross-Project navigation,
reload and cancelled/stale reads; dirty/external changes and uncertain writes;
submodules, immutable Git pagination and worktree races; large trees, files and
previews; keyboard and touch interaction. Production-shaped scenarios must bound
request time, mounted rows and rendering work while preserving reachability of
all content. Cover Light, Dark and Paper on desktop and narrow layouts.
