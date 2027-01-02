import { useEffect, useState } from 'react'
import type { Agent } from '@/types/agent'
import { ChatFailureGlyph, TerminalSquareGlyph } from '../IconGlyphs'
import type { AgentStatusDisplayState } from './agent-row-state'

export function TaskProgressRing({
  percent,
  size = 13,
  className = 'code-agent-progress-ring',
  decorative = false,
  label,
}: {
  percent: number
  size?: number
  className?: string
  decorative?: boolean
  label?: string
}) {
  const clampedPercent = Math.max(0, Math.min(100, Math.round(percent)))
  const strokeWidth = 2
  const center = size / 2
  const radius = (size - strokeWidth) / 2
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference * (1 - clampedPercent / 100)

  return (
    <span
      className={className}
      data-testid={decorative ? undefined : 'code-agent-task-progress-ring'}
      data-progress-percent={clampedPercent}
      role={decorative ? undefined : 'progressbar'}
      aria-valuemin={decorative ? undefined : 0}
      aria-valuemax={decorative ? undefined : 100}
      aria-valuenow={decorative ? undefined : clampedPercent}
      aria-label={decorative ? undefined : label || `${clampedPercent}%`}
      aria-hidden={decorative ? true : undefined}
    >
      <svg
        className="code-agent-progress-ring-svg"
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden="true"
        focusable="false"
      >
        <circle
          className="code-agent-progress-ring-track"
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
        />
        <circle
          className="code-agent-progress-ring-arc"
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          transform={`rotate(-90 ${center} ${center})`}
        />
      </svg>
    </span>
  )
}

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

export function AgentStatusIndicator({
  state,
  className,
  decorative = false,
  taskProgress,
  taskProgressLabel,
}: {
  state: AgentStatusDisplayState
  className: string
  decorative?: boolean
  taskProgress?: Agent['taskProgress']
  taskProgressLabel?: string
}) {
  const label = state.failureMessage || state.detachedTitle
  if (state.statusIndicatorVisible && label) {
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
  if (taskProgress && state.lifecycleStatus !== 'stopped' && state.lifecycleStatus !== 'dead') {
    return (
      <TaskProgressRing
        percent={taskProgress.percent}
        size={13}
        className={`${className} task-progress`}
        decorative={decorative}
        label={taskProgressLabel}
      />
    )
  }
  if (!state.statusIndicatorVisible) return null
  // Completion unmounts the timer immediately. A replacement runtime/command
  // gets its own delay even when its preceding idle update was coalesced.
  return <StatusIndicator key={`${state.statusIndicatorKey}:${state.statusIndicatorDelayMs}`} state={state} className={className} decorative={decorative} />
}
