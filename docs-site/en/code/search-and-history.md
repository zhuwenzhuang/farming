---
description: Search across active Projects, Agents, and files, and inspect or resume past Codex, Claude Code, and OpenCode sessions in History.
---

# Search and History

Search finds current Projects, Agents, and files. History finds Sessions that have ended or no longer appear in the current list.

## Global Search

Search by Agent title, Project name, file name, or file path. File results show
their Project, a distinguishing workspace label when Projects share a name, and
the complete relative path, so same-named files remain distinct.
Select a result or press Enter to open that exact file and reveal it in the
Project tree. A mounted Project's absolute path may also include `:line:column`
or `#LlineCcolumn` to jump to a location.

<ThemeImage light="/cn/assets/search.png" dark="/cn/assets/search-dark.png" paper="/cn/assets/search-paper.png" alt="Search current work" />

Opening Search triggers a fresh read of available data. A timeout or failure is shown explicitly instead of presenting stale results as current.
If a file moves between Search and opening, Farming keeps Search visible and
reports the failed path instead of opening a different match.
Closing or changing Search cancels an in-progress file open. A timeout ends in
an explicit incomplete or failed state with Retry instead of loading forever.

## History

History lists conversations in one continuous timeline, most recently active first. The project filter at the top defaults to **All** alongside your recent repositories; select **More** to expand all projects or inspect temporary, worktree-free, and tool directories under **Other directories**. Git worktrees are grouped under their main repository in the filter while preserving each Session’s original workspace when resumed.

Select a Session title to open it in the same Chat view and Composer—or jump straight back to an already-open Agent on the main page. Scrolling up loads earlier turns automatically, and the Composer shows the model, reasoning and permission choices available for that Agent (changes take effect when you send). Select **History** in the sidebar again or press Escape to return to the timeline. Agent-authored tags and notes appear read-only in History and read-only share links.

Farming tries to resume the original Session when you send your first message. If another client holds the Session, a notice appears above the Composer and your draft stays editable. Send again when the other client releases the Session.

Search earlier work by title, Resume ID, command, Provider, Workspace, or indexed conversation text. An exact Resume ID comes first, followed by titles containing all search terms. Other matches follow. Within each group, the most recently updated items appear first.

<ThemeImage light="/cn/assets/history.png" dark="/cn/assets/history-dark.png" paper="/cn/assets/history-paper.png" alt="Search History" />

Whether a Session can resume depends on its Provider and type:

- supported coding Agents continue the original Session;
- output-only history can be read but may not resume;
- ordinary Shell Sessions generally cannot resume like coding Agent Sessions.

## Use useful titles

Titles should describe the result or problem—“Fix duplicate pagination items,” not “Task 3.” Clear titles directly improve Search and History.

## Check before resuming

Confirm that the Workspace still exists, branch and files match the Session's expectations, Provider authentication is valid, and another Agent is not modifying the same worktree.
