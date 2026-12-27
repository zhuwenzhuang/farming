// Version-locked insertion points. A changed upstream boundary must be reviewed.
export function integrateCodexPeerMessages(source: string): string {
  source = source.replace(/^#![^\n]*\n/, '');
  const replace = (from: string, to: string) => {
    if (source.split(from).length !== 2) throw new Error(`Expected one Codex peer boundary: ${from.slice(0, 100)}`);
    source = source.replace(from, to);
  };
  // The standard steering path must carry the same client identity as the
  // legacy Codex extension, through parsing, queueing and the native request.
  replace('      sessionId,\n      prompt,\n      ...idleBehavior', '      sessionId,\n      prompt,\n      clientMessageId: params["clientMessageId"],\n      ...idleBehavior');
  replace('    const clientUserMessageId = insertion?.messageId ?? randomUUID5();', '    const clientUserMessageId = params.clientMessageId || insertion?.messageId || randomUUID5();');
  // The reviewed adapter patch preserves clientId for both ACP protocol versions.
  // Reuse history's content conversion for live receiver-owned input. These
  // messages may have no sender metadata; visibility must not depend on it.
  replace('      await promptClient.subscribeToSessionEvents(', `      promptEventHandler.farmingUserMessageUpdates = item => this.createUserMessageUpdates(item);
      await promptClient.subscribeToSessionEvents(`);
  replace('    if (ignoredBySubagents) return;', `    if (ignoredBySubagents) return;
    if (notification.method === "item/completed" && notification.params.item.type === "userMessage") {
      const item = notification.params.item;
      const chunks = await this.farmingUserMessageUpdates(item);
      await this.session.update({ sessionUpdate: "session_message", _meta: { farming: { messageRole: "user" } }, messageId: item.clientId || item.id,
        content: chunks.map(chunk => chunk.content) }, this.subagents.notificationSessionId(notification));
      return;
    }`);
  replace('      case "rawResponseItem/completed":\n', '');
  replace('      // ignored events\n', '      case "rawResponseItem/completed":\n        return farmingCodexPeerUpdate(notification.params.item, notification.params.farmingReceiptTimestamp);\n      // ignored events\n');
  replace('return await this.sendRequest({ method: "thread/start", params });', 'return await this.sendRequest({ method: "thread/start", params: { ...params, experimentalRawEvents: true } });');
  replace(
    '            if (duringTurn) await promptEventHandler.handleNotification(event);\n            else await promptEventHandler.handleSessionScopedNotification(event);\n            this.handleAsyncQuestion(sessionState, event);',
    `            let peerReceiptError = null;
            if (duringTurn) {
              try {
                await farmingSyncCodexPeerReceipts(sessionState, event, promptClient.codexClient,
                  receipt => promptEventHandler.handleNotification(receipt));
              } catch (error) {
                peerReceiptError = error;
              }
              await promptEventHandler.handleNotification(event);
            } else await promptEventHandler.handleSessionScopedNotification(event);
            this.handleAsyncQuestion(sessionState, event);
            if (peerReceiptError) throw peerReceiptError;`,
  );
  replace(
    'untilSessionClose(historyEntries(entryPages, cursors, this.protocolVersion === 2), checkOpen)',
    'untilSessionClose(farmingMergePeerHistory(historyEntries(entryPages, cursors, this.protocolVersion === 2), await farmingCodexPeerHistory(thread), true, sessionState.delivery === void 0 && sessionState.sessionId === thread.id ? sessionState : void 0), checkOpen)',
  );
  replace('return turn ? turnItemsForReplay(legacyHistoryEntries([turn])) : null;', 'return turn ? farmingMergePeerHistory(turnItemsForReplay(legacyHistoryEntries([turn])), await farmingCodexPeerHistory(legacy.thread, new Set([turn.id]))) : null;');
  replace('if (turn) return turnItemsForReplay(this.codexClient.threadItemEntryPages(sessionId, { turnId: turn.id }));', 'if (turn) return farmingMergePeerHistory(turnItemsForReplay(this.codexClient.threadItemEntryPages(sessionId, { turnId: turn.id })), await farmingCodexPeerHistory(metadata.thread, new Set([turn.id])));');
  replace('  async createHistoryUpdates(item, sessionState) {\n', '  async createHistoryUpdates(item, sessionState) {\n    if (item.type === "farmingPeerMessage") return [item.update];\n');
  return source;
}
