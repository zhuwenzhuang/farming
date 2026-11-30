import { createElement, type ReactNode } from 'react'
import type { BoardElement } from '@/lib/kanban/board-frame'

export const reactBoardElement: BoardElement<ReactNode> = (tag, { class: className, ...attrs }, ...children) =>
  createElement(tag, { ...attrs, className, key: attrs['data-column'] }, ...children)
