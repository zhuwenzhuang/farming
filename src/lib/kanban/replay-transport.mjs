// The same transport is used in the native board and the embedded playback deck.
export function replayTransport(playing, disabled, zh = true) {
  const off = disabled ? 'disabled' : '';
  return `<button type="button" class="kb-replay-icon" data-replay-first title="${zh ? '回到起点' : 'First frame'}" ${off}>⏮</button>
    <button type="button" class="kb-replay-icon" data-replay-prev title="${zh ? '上一里程碑（←）' : 'Previous frame'}" ${off}>⏪</button>
    <button type="button" class="kb-replay-play ${playing ? 'is-playing' : ''}" data-replay-toggle title="${zh ? '播放 / 暂停（空格）' : 'Play / Pause (Space)'}" ${off}>${playing ? (zh ? '⏸ 暂停' : '⏸ Pause') : (zh ? '▶ 播放' : '▶ Play')}</button>
    <button type="button" class="kb-replay-icon" data-replay-next title="${zh ? '下一里程碑（→）' : 'Next frame'}" ${off}>⏩</button>`;
}
