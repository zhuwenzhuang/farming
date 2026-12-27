import fs from 'node:fs'
import path from 'node:path'

export interface DesktopWindowBounds {
  width: number
  height: number
  x?: number
  y?: number
  maximized?: boolean
}

export interface DesktopWorkArea {
  x: number
  y: number
  width: number
  height: number
}

export const DEFAULT_DESKTOP_WINDOW_BOUNDS = {
  width: 1440,
  height: 960,
  minWidth: 900,
  minHeight: 600,
} as const

export const DESKTOP_DARK_BACKGROUND_COLOR = '#181818'
export const DESKTOP_LIGHT_BACKGROUND_COLOR = '#ffffff'

export function desktopWindowBackgroundColor(shouldUseDarkColors: boolean): string {
  return shouldUseDarkColors ? DESKTOP_DARK_BACKGROUND_COLOR : DESKTOP_LIGHT_BACKGROUND_COLOR
}

function finiteInteger(value: unknown): number | undefined {
  const number = Number(value)
  return Number.isFinite(number) ? Math.round(number) : undefined
}

function intersectsWorkArea(
  bounds: { x: number; y: number; width: number; height: number },
  area: DesktopWorkArea,
): boolean {
  const overlapX = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x)
  const overlapY = Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y)
  return overlapX >= 100 && overlapY >= 100
}

export function normalizeDesktopWindowBounds(
  input: unknown,
  workAreas: readonly DesktopWorkArea[] = [],
): DesktopWindowBounds {
  const record = input && typeof input === 'object' && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {}
  const width = Math.max(
    DEFAULT_DESKTOP_WINDOW_BOUNDS.minWidth,
    Math.min(8_192, finiteInteger(record.width) ?? DEFAULT_DESKTOP_WINDOW_BOUNDS.width),
  )
  const height = Math.max(
    DEFAULT_DESKTOP_WINDOW_BOUNDS.minHeight,
    Math.min(8_192, finiteInteger(record.height) ?? DEFAULT_DESKTOP_WINDOW_BOUNDS.height),
  )
  const x = finiteInteger(record.x)
  const y = finiteInteger(record.y)
  const maximized = record.maximized === true
  if (x === undefined || y === undefined) return { width, height, maximized }
  if (
    workAreas.length > 0
    && !workAreas.some(area => intersectsWorkArea({ x, y, width, height }, area))
  ) {
    return { width, height, maximized }
  }
  return { width, height, x, y, maximized }
}

export function loadDesktopWindowBounds(
  filePath: string,
  workAreas: readonly DesktopWorkArea[] = [],
): DesktopWindowBounds {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown
    return normalizeDesktopWindowBounds(parsed, workAreas)
  } catch {
    return {
      width: DEFAULT_DESKTOP_WINDOW_BOUNDS.width,
      height: DEFAULT_DESKTOP_WINDOW_BOUNDS.height,
      maximized: false,
    }
  }
}

export function saveDesktopWindowBounds(filePath: string, bounds: DesktopWindowBounds): void {
  const normalized = normalizeDesktopWindowBounds(bounds)
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    const temporaryFile = `${filePath}.tmp`
    fs.writeFileSync(temporaryFile, `${JSON.stringify(normalized, null, 2)}\n`, { mode: 0o600 })
    fs.renameSync(temporaryFile, filePath)
  } catch {
    // Window geometry persistence is best-effort and must never block shutdown.
  }
}
