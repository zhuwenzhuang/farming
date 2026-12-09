import type { KanbanReplay, KanbanDetail } from '../../../shared/kanban'
import type { ReplayWindow } from '../../../shared/kanban-replay-window'
import type { StationReading } from './replay-stations.mjs'

export type ReplayHistory = KanbanReplay & { recording?: ReplayWindow }
export type PlaybackOptions = { source: string; tag: string; since: string; until: string; milestonesOnly: boolean;
  compressIdle: boolean; mode: string; speed: number }
export type ReplayEvent = ReplayWindow['events'][number] & { action?: string }
export interface ReplaySession {
  readonly frame: number; readonly playing: boolean; readonly clock: number
  events: ReplayEvent[]; tags: string[]; start: number; end: number; imported: boolean
  window: {since?: string; until?: string}; readonly skipNote?: string
  status(snapshot: ReturnType<ReplaySession['snapshot']>, zh: boolean): string
  snapshot(): { items: (KanbanDetail & { _replayTouched?: boolean; _replayFloatRank?: number })[]; activeBeeCount: number; activeResourceCount: number; counters: Record<string, number>; stageFlowMap: Record<string, StationReading> }
  visible(): number[]; waveform(): string; seek(frame: number): void; seekTime(time: number): void
  step(direction: number): void; toggle(): void; pause(): void; activate(): void; dispose(): void; finishTransition(): void
}
export function createReplaySession(history: ReplayHistory, options: PlaybackOptions,
  root: () => HTMLElement | null, notify: () => void): ReplaySession
