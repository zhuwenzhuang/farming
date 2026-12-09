export function replayShortcut(event: Pick<KeyboardEvent, 'key'|'defaultPrevented'|'metaKey'|'ctrlKey'|'altKey'>, target: Element | null): 'prev'|'next'|'toggle'|'flow'|'detail'|null
export function replayReturnControls(wasPlaying: boolean, zh?: boolean): {action: 'pause'|'resume'; label: string}[]
export function replayControls(playing: boolean, zh: boolean): { action: 'first' | 'prev' | 'toggle' | 'next'; title: string; className: string; content: string }[]
export function replayTransport(playing: boolean, disabled: boolean, zh?: boolean): string
