// The same transport is used in the native board and the embedded playback deck.
export function replayControls(playing, zh) {
  const icon = path => `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  return [
    { action: 'first', title: zh ? '回到起点' : 'First frame', className: 'kb-replay-icon', content: icon('M4 3v10 M12 3L7 8l5 5') },
    { action: 'prev', title: zh ? '上一里程碑（←）' : 'Previous frame', className: 'kb-replay-icon', content: icon('M10 3L5 8l5 5') },
    { action: 'toggle', title: zh ? '播放 / 暂停（空格）' : 'Play / Pause (Space)', className: 'kb-replay-play' + (playing ? ' is-playing' : ''), content: playing ? (zh ? '暂停' : 'Pause') : (zh ? '播放' : 'Play') },
    { action: 'next', title: zh ? '下一里程碑（→）' : 'Next frame', className: 'kb-replay-icon', content: icon('M6 3l5 5-5 5') },
  ];
}

export function replayTransport(playing, disabled, zh = true) {
  return replayControls(playing, zh).map(({ action, title, className, content }) =>
    `<button type="button" class="${className}" data-replay-${action} title="${title}" ${disabled ? 'disabled' : ''}>${content}</button>`).join('\n');
}
