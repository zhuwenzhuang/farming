import type { DirectoryAgent } from '../../../shared/kanban'
export function directoryContents(options: {
  agents?: DirectoryAgent[]; selected?: DirectoryAgent; next?: string | null; zh?: boolean
}): { heading: string; body: string }
export function copyCoordinate(button: HTMLElement, zh?: boolean): Promise<void>
