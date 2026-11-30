import { useMemo } from 'react'
import { beeBadgeAvatar, beeSvg } from '@/lib/kanban/agent-bee.mjs'
import '@/lib/kanban/bee-motion.css'
import '@/lib/kanban/presentation.css'

export function KanbanBee({ color = 0, mode = 'working', provider, avatar = false }: {
  color?: number; mode?: string; provider?: string; avatar?: boolean
}) {
  // Both helpers generate their own unique SVG clip IDs and escape provider labels.
  const html = useMemo(() => avatar ? beeBadgeAvatar(color, mode, provider) : beeSvg(color, mode),
    [avatar, color, mode, provider])
  return <span className="farming-bee" aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />
}
