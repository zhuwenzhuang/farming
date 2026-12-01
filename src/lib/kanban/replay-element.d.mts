export const REPLAY_SPEEDS: readonly [1, 2, 5, 10]
export const REPLAY_SPEED_DELAY: Record<1 | 2 | 5 | 10, number>
export const REPLAY_CLOCK_READ_DWELL: Record<1 | 2 | 5 | 10, number>
export const REPLAY_ZOOM_MODES: readonly (readonly [string, string])[]
export const REPLAY_TIME_MODES: readonly (readonly [string, string])[]
export const WEEKDAY_ZH: readonly string[]
export function fmtReplayClock(iso?: string): string
export function fmtCompactDuration(milliseconds?: number): string
