// The same transport is used in the native board and the embedded playback deck.
export function replayTransport(playing, disabled, zh = true) {
  const off = disabled ? 'disabled' : '';
  const icon = path => `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  return `<button type="button" class="kb-replay-icon" data-replay-first title="${zh ? '回到起点' : 'First frame'}" ${off}>${icon('M4 3v10 M12 3L7 8l5 5')}</button>
    <button type="button" class="kb-replay-icon" data-replay-prev title="${zh ? '上一里程碑（←）' : 'Previous frame'}" ${off}>${icon('M10 3L5 8l5 5')}</button>
    <button type="button" class="kb-replay-play ${playing ? 'is-playing' : ''}" data-replay-toggle title="${zh ? '播放 / 暂停（空格）' : 'Play / Pause (Space)'}" ${off}>${playing ? (zh ? '暂停' : 'Pause') : (zh ? '播放' : 'Play')}</button>
    <button type="button" class="kb-replay-icon" data-replay-next title="${zh ? '下一里程碑（→）' : 'Next frame'}" ${off}>${icon('M6 3l5 5-5 5')}</button>`;
}
