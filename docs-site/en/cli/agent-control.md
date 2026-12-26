---
description: Reference for Farming CLI Agent control commands used for bounded automation against an authenticated Farming instance.
---

# Agent control commands

Agent control commands support bounded automation. Except for `skills`, most commands connect to a running Farming instance and read that instance's Token.

## Connection and authentication

By default, the CLI discovers the address and Token from the default configuration instance. Pass `--config-dir <path>` for another instance.

Inside a Farming Agent Runtime, the CLI also receives the current Agent identity. `FARMING_CONTROL_URL` and `FARMING_TOKEN_FILE` can override discovery for external automation, but are not ordinary required settings.

Missing authentication, connection failures, HTTP errors, and timeouts return non-zero exit codes.

```bash
farming list --config-dir /path/to/farming-config --json
```

## Commands

| Command | Result |
| --- | --- |
| `farming skills` | Print Farming Skill guidance for the Main Agent |
| `farming capabilities [--json]` | Read Browser and experimental Computer capability |
| `farming list [--json] [--parent <agentId>]` | List Agents, optionally by Parent |
| `farming spawn [options] -- <command...>` | Start an Agent or command in a Workspace |
| `farming output <agentId> [--tail <chars>] [--json]` | Read recent Agent output |
| `farming mark-read <agentId> [--through <attentionSeq>]` | Acknowledge reviewed output |
| `farming archive <agentId> [--through <attentionSeq>]` | Archive a reviewed, idle Agent and keep its history |
| `farming send <agentId> <text...>` | Send one line of input |
| `farming title <concise-title...>` | Update the current Runtime's title |
| `farming kill <agentId>` | Stop and delete an Agent |

## skills and capabilities

`farming skills` takes no arguments and does not need a Server. `farming capabilities --json` reports current Browser and Computer availability with the next supported command.

## list

```bash
farming list
farming list --json
farming list --parent "$FARMING_AGENT_ID"
```

Automation should use JSON rather than parsing human output.

## spawn

```bash
farming spawn --workspace /repo --task "Run focused tests and summarize failures" -- codex
farming spawn --workspace /repo --json -- bash -lc "npm test"
```

```text
farming spawn [--workspace <path>] [--task <text>]
  [--parent <agentId>] [--json] -- <command...>
```

The executable cannot be empty. Arguments remain distinct; callers do not need to reconstruct a shell string.

## output and send

`farming output agent-123 --tail 2000` reads recent characters. Missing Agents and unreadable output fail explicitly.

`farming send agent-123 "Run the new regression test"` appends Enter. A transport timeout is uncertain; inspect output before resending.

## title

```bash
farming title "Fix History request ordering"
```

`title` works only inside the current Farming Agent Runtime, where Agent identity and title authorization are available.

## Review delegated work

The spawning Agent collects results. `farming spawn` defaults the parent to `FARMING_AGENT_ID`. Pass `parentAgentId` explicitly when using the Control API directly. Use `farming list --parent "$FARMING_AGENT_ID" --json` to find its direct children. Check `runtimeObservation.phase` and `chatTurn.status` for actual work. Read the latest Chat reply or terminal output with `output --json`. Increase `--tail` if `truncated` is true. After verifying the result, use the same returned `attentionSeq` for both commands.

```bash
farming output agent-123 --json
# attentionSeq = 7
farming mark-read agent-123 --through 7
farming archive agent-123 --through 7
```

Inside an Agent, both commands require `--through` and only apply to direct delegations. Recheck state after a conflict or timeout. Leave failures, pending decisions and follow-up work open. Archive stops the runtime while retaining session history.

## kill

```bash
farming kill agent-123
```

This is destructive. Verify the exact Agent ID with `list` and `output`, and confirm that its runtime state and Resources are no longer needed.

## Browser and Computer

- `farming browser --help`: Browser Resources, navigation, interaction, and inspection.
- `farming computer --help`: experimental Computer tools and workflow.

See the [Agent Browser workflow](../browser/agent-workflow).
