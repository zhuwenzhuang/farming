import { useEffect, useState } from 'react'
import { ChatFailureGlyph, TerminalSquareGlyph } from '../IconGlyphs'
import type { AgentStatusDisplayState } from './agent-row-state'

function StatusIndicator({ state, className, decorative }: {
  state: AgentStatusDisplayState
  className: string
  decorative: boolean
}) {
  const [revealed, setRevealed] = useState(state.statusIndicatorDelayMs === 0)
  useEffect(() => {
    if (state.statusIndicatorDelayMs === 0) return
    const timer = window.setTimeout(() => setRevealed(true), state.statusIndicatorDelayMs)
    return () => window.clearTimeout(timer)
  }, [state.statusIndicatorDelayMs])

  return (
    <span
      className={`${className} ${state.lifecycleStatus} ${state.turnActive ? 'turn-active' : ''}`}
      style={revealed ? undefined : { visibility: 'hidden' }}
      aria-hidden={decorative ? true : undefined}
      title={decorative ? undefined : state.commandTitle || state.lifecycleStatus}
    />
  )
}

export function AgentStatusIndicator({ state, className, decorative = false }: {
  state: AgentStatusDisplayState
  className: string
  decorative?: boolean
}) {
  if (!state.statusIndicatorVisible) return null
  const label = state.failureMessage || state.detachedTitle
  if (label) {
    const marker = state.failureMessage ? 'code-agent-chat-failure' : 'code-agent-background-task'
    return (
      <span
        className={`${className} code-agent-status-glyph ${marker}`}
        data-testid={marker}
        title={label}
        aria-label={label}
        role="img"
      >
        {state.failureMessage ? <ChatFailureGlyph /> : <TerminalSquareGlyph />}
      </span>
    )
  }
  // Completion unmounts the timer immediately. A replacement runtime/command
  // gets its own delay even when its preceding idle update was coalesced.
  return <StatusIndicator key={`${state.statusIndicatorKey}:${state.statusIndicatorDelayMs}`} state={state} className={className} decorative={decorative} />
}
