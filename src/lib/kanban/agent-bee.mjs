// Migrated from Cleanroom agent-bee.mjs. Host applications import these renderer functions from Farming.
const _esc = v => String(v ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

let _beeUidSeq = 0;

export function beeSvg(colorIdx = 0, mode = 'working') {
  const idx = Math.abs(Number(colorIdx) || 0) % 6;
  const isResting = mode === 'resting';
  const cid = `agb-${++_beeUidSeq}`;
  if (isResting) {
    return `<svg class="kb-bee-svg kb-bee-${idx} is-resting" viewBox="0 0 36 32" aria-hidden="true">
      <defs><clipPath id="${cid}"><ellipse cx="16.2" cy="20.6" rx="9.6" ry="6.4"/></clipPath></defs>
      <g class="kb-bee-actor">
        <ellipse cx="12.4" cy="14.0" rx="6.6" ry="2.4" transform="rotate(-7 12.4 14.0)" fill="var(--bee-wing)" stroke="var(--bee-wing-bd)" stroke-width="1.25"/>
        <ellipse cx="14.6" cy="14.7" rx="6.9" ry="2.55" transform="rotate(-3 14.6 14.7)" fill="var(--bee-wing)" stroke="var(--bee-wing-bd)" stroke-width="1.3"/>
        <path d="M7.0 19.2 L3.2 20.6 L7.0 22.0 Z" fill="#1e2430"/>
        <g clip-path="url(#${cid})">
          <rect x="6" y="13" width="21" height="15" fill="var(--bee-c)"/>
          <rect x="10.2" y="13" width="3.1" height="15" fill="#1e2430"/>
          <rect x="15.5" y="13" width="3.1" height="15" fill="#1e2430"/>
        </g>
        <ellipse cx="16.2" cy="20.6" rx="9.6" ry="6.4" fill="none" stroke="#1e2430" stroke-width="1.6"/>
        <path d="M20.4 19.8 Q22.1 21.5 23.7 19.8" stroke="#1e2430" stroke-width="1.6" fill="none" stroke-linecap="round"/>
        <path d="M22.2 15.2 Q24.4 12.8 26.8 13.7" stroke="#1e2430" stroke-width="1.45" fill="none" stroke-linecap="round"/>
        <circle cx="27.1" cy="13.8" r="1.25" fill="#1e2430"/>
      </g>
      <text class="kb-zzz-1" x="25.2" y="12.2" font-size="9.4" font-weight="800" fill="var(--kb-park-fg, #b45309)">z</text>
      <text class="kb-zzz-2" x="29.6" y="8.2" font-size="7.6" font-weight="800" fill="var(--kb-park-fg, #b45309)">z</text>
    </svg>`;
  }
  return `<svg class="kb-bee-svg kb-bee-${idx} is-working" viewBox="0 0 36 32" aria-hidden="true">
    <defs><clipPath id="${cid}"><ellipse cx="18.6" cy="19.2" rx="9.6" ry="6.6"/></clipPath></defs>
    <path class="kb-buzz-1" d="M1.2 16.8h4.2" stroke="var(--kb-text-secondary, #64748b)" stroke-width="1.5" stroke-linecap="round"/>
    <path class="kb-buzz-2" d="M2.2 21.4h3.5" stroke="var(--kb-text-secondary, #64748b)" stroke-width="1.4" stroke-linecap="round"/>
    <g class="kb-bee-actor">
      <path class="kb-wing-arc" d="M10.0 5.4 Q17.6 0.6 25.4 5.4" stroke="var(--bee-wing-bd)" stroke-width="1.25" stroke-dasharray="2.4 2.0" fill="none" stroke-linecap="round"/>
      <ellipse class="kb-wing-back" cx="15.0" cy="8.0" rx="4.0" ry="6.4" fill="var(--bee-wing)" stroke="var(--bee-wing-bd)" stroke-width="1.3"/>
      <ellipse class="kb-wing-front" cx="19.2" cy="7.6" rx="4.5" ry="6.9" fill="var(--bee-wing)" stroke="var(--bee-wing-bd)" stroke-width="1.4"/>
      <path d="M9.4 17.7 L5.2 19.2 L9.4 20.7 Z" fill="#1e2430"/>
      <g clip-path="url(#${cid})">
        <rect x="8.5" y="12" width="21" height="15" fill="var(--bee-c)"/>
        <rect x="12.6" y="12" width="3.1" height="15" fill="#1e2430"/>
        <rect x="17.9" y="12" width="3.1" height="15" fill="#1e2430"/>
      </g>
      <ellipse cx="18.6" cy="19.2" rx="9.6" ry="6.6" fill="none" stroke="#1e2430" stroke-width="1.6"/>
      <circle cx="24.0" cy="18.0" r="1.75" fill="#1e2430"/>
      <circle cx="24.55" cy="17.45" r="0.6" fill="#ffffff"/>
      <path d="M24.2 13.6 Q26.6 9.5 29.3 9.8" stroke="#1e2430" stroke-width="1.5" fill="none" stroke-linecap="round"/>
      <circle cx="29.6" cy="9.8" r="1.3" fill="#1e2430"/>
    </g>
  </svg>`;
}

const QODER_PATHS = `<path d="M23.376 14.458v-4.056c0-2.304-1.003-4.154-2.748-5.075L11.612.574l-.046.086-.045.086c1.68.886 2.644 2.673 2.644 4.902v4.056a7.928 7.928 0 01-.014.454l-.005.061c-.005.081-.01.164-.018.245a4.897 4.897 0 01-.011.1l-.01.076c-.008.068-.015.135-.025.203l-.018.113-.01.058a9.99 9.99 0 01-.098.513l-.007.03a7.209 7.209 0 01-.074.294l-.024.086c-.027.099-.056.197-.087.296l-.027.085a9.592 9.592 0 01-.111.323l-.033.085-.018.046c-.032.082-.064.166-.098.248-.019.048-.04.096-.061.145l-.007.017a6 6 0 01-.084.187c-.024.056-.05.11-.077.165-.03.061-.058.122-.089.182a9.423 9.423 0 01-.176.332c-.03.056-.062.111-.094.167-.031.053-.062.108-.095.16-.033.055-.066.11-.101.164-.033.053-.065.104-.1.155-.034.055-.07.107-.111.169l-.099.144a15.193 15.193 0 01-.34.457c-.04.05-.08.102-.121.151l-.107.128-.007.008a6.987 6.987 0 01-.262.298l-.149.16-.116.12a9.562 9.562 0 01-.204.198l-.03.03-.072.069a9.05 9.05 0 01-.263.235l-.025.022-.029.026-.042.035a11.7 11.7 0 01-.22.18l-.07.055-.018.013a8.904 8.904 0 01-.194.146c-.029.02-.057.042-.086.063a7.7 7.7 0 01-.22.152l-.057.04a8.865 8.865 0 01-.293.185l-.062.037a10.424 10.424 0 01-.307.173l-.037.02-.196.103-.108.052-.012.006a6.196 6.196 0 01-.315.143c-.065.028-.13.054-.196.08l-.035.014-.086.034c-.07.026-.143.05-.215.075l-.039.014-.064.023a8.056 8.056 0 01-.323.097l-.63.173a7.285 7.285 0 01-.33.08l-.07.015c-.053.012-.104.023-.157.032l-.065.011-.085.015a2.332 2.332 0 01-.194.027l-.085.01a4.715 4.715 0 01-.16.018l-.034.003a4.861 4.861 0 01-.246.016h-.033a2.714 2.714 0 01-.155.005h-.106a3.384 3.384 0 01-.225-.007H4.86l-.15-.012-.066-.006a5.586 5.586 0 01-.187-.02l-.04-.005a5.14 5.14 0 01-.219-.035l-.054-.01a6.943 6.943 0 01-.347-.082l-.03-.008-.038-.01a5.034 5.034 0 01-.269-.086l-.063-.023a4.216 4.216 0 01-.188-.073l-.071-.031-.016-.007a4.959 4.959 0 01-.16-.074l-.026-.013a.164.164 0 00-.014-.007l-.671-.351.486.486h.016l8.995 4.742.093.048.03.014.02.01c.056.026.111.052.169.076l.016.008.073.032.195.076.022.008a.718.718 0 01.03.012l.014.004a4.693 4.693 0 00.323.1l.027.007c.073.02.147.038.22.055l.018.004.027.006.066.013.088.016c.075.014.15.026.226.038l.042.004c.064.009.128.016.193.022l.126.012.06.003.05.002.098.005c.046.002.094.002.14.003h.12c.05 0 .1-.002.161-.005h.033l.07-.004a6.17 6.17 0 00.184-.014l.033-.003a.753.753 0 00.058-.005l.108-.012.081-.01.08-.01.129-.021.082-.014.071-.012c.054-.01.107-.021.16-.033l.066-.013.059-.013c.096-.022.192-.046.287-.073l.63-.172a7.354 7.354 0 00.397-.122l.04-.015c.075-.025.149-.051.222-.078.032-.011.062-.024.093-.037l.03-.012c.067-.027.135-.054.2-.082l.128-.056.195-.09.021-.01.102-.05c.068-.034.135-.069.202-.105l.037-.02.073-.038c.08-.044.16-.092.24-.139l.026-.015a8.086 8.086 0 00.322-.2l.065-.045 1.98.902a1.748 1.748 0 002.472-1.59v-7.33l.004.004z" fill="#2ADB5C"/><path d="M11.617.576a3.904 3.904 0 00-.093-.047c-.016-.009-.033-.016-.05-.024a5.854 5.854 0 00-.166-.077l-.09-.04a4.094 4.094 0 00-.194-.074c-.017-.006-.035-.015-.053-.02l-.013-.005a5.18 5.18 0 00-.277-.088l-.07-.019a4.034 4.034 0 00-.219-.053c-.015-.003-.03-.008-.044-.012L10.253.1l-.057-.011a5.177 5.177 0 00-.225-.036L9.928.047a5.972 5.972 0 00-.191-.022L9.669.02a1.33 1.33 0 00-.058-.005L9.515.009a4.058 4.058 0 00-.111-.005C9.354 0 9.304 0 9.254 0h-.109c-.052 0-.106.004-.16.004L8.884.01A5.32 5.32 0 008.7.022l-.083.006h-.008c-.05.005-.1.013-.15.019l-.12.014c-.056.008-.112.018-.169.028-.037.006-.074.011-.11.018a7.054 7.054 0 00-.572.133l-.63.172c-.111.031-.22.064-.33.1-.037.011-.072.025-.108.037a12.91 12.91 0 00-.345.126c-.067.027-.133.054-.2.083l-.128.055a11.916 11.916 0 00-.318.15 7.376 7.376 0 00-.311.163c-.082.045-.16.092-.24.14a9.424 9.424 0 00-.35.218l-.016.01-.06.04a9.242 9.242 0 00-.51.37 12.54 12.54 0 00-.315.254l-.043.034-.01.007-.045.041c-.09.078-.18.158-.268.24l-.106.101c-.07.067-.139.135-.207.204l-.056.054-.063.067-.153.164-.12.133-.148.17c-.024.03-.049.057-.073.086l-.043.053a5.96 5.96 0 00-.123.155l-.118.151c-.04.053-.08.106-.118.16l-.075.101-.038.056-.107.155-.11.164a9.91 9.91 0 00-.168.265c-.012.02-.023.043-.037.063a12.43 12.43 0 00-.192.335l-.09.168c-.019.034-.04.07-.057.105-.011.022-.02.043-.032.065l-.092.188-.08.167a19.15 19.15 0 00-.083.192c-.017.038-.035.076-.05.115-.008.016-.014.034-.021.051-.035.083-.067.167-.1.253l-.051.134c-.04.11-.077.22-.113.33l-.02.057c0 .002 0 .005-.002.007l-.008.026c-.032.1-.06.2-.09.301l-.023.089c-.027.1-.052.2-.075.301l-.007.03a7.63 7.63 0 00-.057.267l-.008.048c-.015.074-.026.148-.038.223L.082 8.4c-.011.078-.02.156-.029.234-.006.051-.013.103-.017.154a6.57 6.57 0 00-.02.26c-.003.044-.007.086-.009.13-.004.128-.007.257-.007.386v4.056c0 1.478.42 2.741 1.138 3.692A4.75 4.75 0 002.73 18.67l9.015 4.753c-1.656-.874-2.728-2.685-2.73-5.051v-4.056c0-.13.004-.26.01-.39.002-.043.006-.085.01-.128.005-.088.01-.174.019-.261l.017-.155c.01-.077.018-.155.029-.234l.026-.164c.013-.074.025-.15.039-.223.02-.105.04-.21.064-.313l.008-.031c.023-.1.048-.201.075-.301l.023-.088c.028-.1.058-.202.09-.302l.008-.025.021-.063c.036-.11.073-.22.113-.33l.052-.134c.031-.085.065-.169.1-.253.022-.056.047-.111.07-.166a13.856 13.856 0 01.164-.358c.03-.063.06-.126.092-.188l.088-.172a9.22 9.22 0 01.187-.338l.096-.164c.034-.057.069-.112.104-.168l.1-.159a10.49 10.49 0 01.567-.786l.123-.155.116-.139c.05-.057.098-.115.148-.171a14.092 14.092 0 01.272-.297 9.706 9.706 0 01.432-.425c.088-.083.177-.163.268-.241l.054-.048a10.08 10.08 0 01.553-.435l.092-.068c.075-.053.15-.105.226-.156.019-.013.038-.028.06-.04a9.18 9.18 0 01.362-.227c.08-.047.16-.094.241-.139l.11-.058a7.643 7.643 0 01.521-.256l.126-.056a7.509 7.509 0 01.546-.208l.107-.037c.11-.036.22-.069.33-.1l.63-.172c.095-.026.191-.05.287-.072l.097-.02c.062-.014.125-.029.187-.04l.114-.018c.055-.01.11-.02.166-.028.04-.006.08-.01.12-.014.053-.007.105-.014.157-.019l.083-.006c.061-.005.123-.01.184-.013.034-.003.067-.003.101-.004l.16-.006h.11a3.187 3.187 0 01.261.008l.153.01.067.007c.064.006.128.013.192.022l.043.005a5.232 5.232 0 01.281.047l.141.03c.073.016.146.035.218.053l.07.019c.094.026.187.055.278.087l.067.025a4.326 4.326 0 01.449.19l.143.072L11.617.576z" fill="currentColor"/>`;

export function normalizeProviderKey(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'agy' || s === 'antigravity' || s === 'gemini') return 'agy';
  if (s === 'codex' || s === 'openai') return 'codex';
  if (s === 'qoder' || s === 'qodercli') return 'qoder';
  if (s === 'claude' || s === 'claude-code' || s === 'anthropic') return 'claude';
  if (s === 'qwen' || s === 'qwen-code') return 'qwen';
  if (s === 'opencode') return 'opencode';
  if (s === 'pi') return 'pi';
  return s;
}

export function providerLabel(raw) {
  const k = normalizeProviderKey(raw);
  const map = {agy: 'Antigravity', codex: 'Codex', qoder: 'Qoder', claude: 'Claude Code', qwen: 'Qwen Code', opencode: 'OpenCode', pi: 'Pi'};
  return map[k] || String(raw || '').trim() || 'Agent';
}

export function providerIconSvg(raw, size = 12) {
  const k = normalizeProviderKey(raw);
  const st = `width:${size}px;height:${size}px;display:block;flex:0 0 auto`;
  if (k === 'agy') {
    return `<svg style="${st}" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 1L14.5 13.5L11.6 13.5L9.9 10.1H6.1L4.4 13.5H1.5L8 1ZM8 4.6L6.8 7.5H9.2L8 4.6Z" fill="#4285F4"/><path d="M8 10.5C8.35 11.75 9.25 12.65 10.5 13C9.25 13.35 8.35 14.25 8 15.5C7.65 14.25 6.75 13.35 5.5 13C6.75 12.65 7.65 11.75 8 10.5Z" fill="#A142F4"/></svg>`;
  }
  if (k === 'codex') {
    return `<svg style="${st}" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M13.67 6.1C13.98 5.21 13.91 4.23 13.44 3.42C12.58 1.93 10.72 1.4 9.2 2.14C8.59 1.43 7.71 1 6.76 1C5.04 1 3.64 2.35 3.53 4.04C2.61 4.22 1.8 4.77 1.32 5.59C.46 7.08.93 8.96 2.34 9.9C2.03 10.79 2.1 11.77 2.57 12.58C3.17 13.62 4.27 14.2 5.39 14.2C5.87 14.2 6.36 14.08 6.82 13.86C7.43 14.57 8.31 14.99 9.26 14.99C10.98 14.99 12.38 13.64 12.49 11.95C13.41 11.77 14.22 11.22 14.7 10.4C15.56 8.91 15.09 7.03 13.68 6.09L13.67 6.1ZM12.57 3.92C12.86 4.43 12.93 5.02 12.8 5.58L10.25 4.11C10.1 4.02 9.9 4.02 9.75 4.11L6.5 5.99V4.84L9.5 3.11C10.57 2.49 11.95 2.86 12.57 3.93V3.92ZM9.5 8.87L8 9.74L6.5 8.87V7.14L8 6.27L9.5 7.14V8.87ZM4.5 4.25C4.5 3.01 5.51 2 6.75 2C7.33 2 7.88 2.23 8.3 2.63L5.75 4.1C5.6 4.19 5.5 4.35 5.5 4.53V8.28L4.5 7.7V4.25ZM2.18 6.08C2.47 5.57 2.95 5.22 3.5 5.05V7.99C3.5 8.17 3.6 8.33 3.75 8.42L7 10.3L6 10.88L3 9.15C1.93 8.53 1.56 7.15 2.18 6.08ZM3.43 12.08C3.14 11.57 3.07 10.98 3.2 10.42L5.75 11.89C5.83 11.93 5.91 11.96 6 11.96C6.09 11.96 6.17 11.94 6.25 11.89L9.5 10.01V11.16L6.5 12.89C5.43 13.51 4.05 13.14 3.43 12.07V12.08ZM11.5 11.75C11.5 12.99 10.49 14 9.25 14C8.67 14 8.12 13.77 7.7 13.37L10.25 11.9C10.4 11.81 10.5 11.65 10.5 11.47V7.72L11.5 8.3V11.75ZM13.82 9.92C13.53 10.43 13.05 10.78 12.5 10.95V8.01C12.5 7.83 12.4 7.67 12.25 7.58L9 5.7L10 5.12L13 6.85C14.07 7.47 14.44 8.85 13.82 9.92Z"/></svg>`;
  }
  if (k === 'qoder') {
    return `<svg style="${st}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${QODER_PATHS}</svg>`;
  }
  if (k === 'claude') {
    return `<svg style="${st}" viewBox="0 0 600 600" fill="none" aria-hidden="true"><path fill="#D97757" fill-rule="evenodd" d="M525 273.7h75v77.6h-75V427h-37.2v73H450v-73h-37.2v73H375v-73H225v73h-37.8v-73H150v73h-37.8v-73H75v-75.7H0v-77.6h75V125h450zm-375 0h37.2v-71.1H150zm262.8 0H450v-71.1h-37.2z" clip-rule="evenodd"/></svg>`;
  }
  if (k === 'qwen') {
    return `<svg style="${st}" viewBox="0 0 141.38 140" fill="none" aria-hidden="true"><path fill="#6D44E8" d="m140.93 85-16.35-28.33-1.93-3.34 8.66-15a3.323 3.323 0 0 0 0-3.34l-9.62-16.67c-.3-.51-.72-.93-1.22-1.22s-1.07-.45-1.67-.45H82.23l-8.66-15a3.33 3.33 0 0 0-2.89-1.67H51.43c-.59 0-1.17.16-1.66.45-.5.29-.92.71-1.22 1.22L32.19 29.98l-1.92 3.33H12.96c-.59 0-1.17.16-1.66.45-.5.29-.93.71-1.22 1.22L.45 51.66a3.323 3.323 0 0 0 0 3.34l18.28 31.67-8.66 15a3.32 3.32 0 0 0 0 3.34l9.62 16.67c.3.51.72.93 1.22 1.22s1.07.45 1.67.45h36.56l8.66 15a3.35 3.35 0 0 0 2.89 1.67h19.25a3.34 3.34 0 0 0 2.89-1.67l18.28-31.67h17.32c.6 0 1.17-.16 1.67-.45s.92-.71 1.22-1.22l9.62-16.67a3.323 3.323 0 0 0 0-3.34ZM51.44 3.33 61.07 20l-9.63 16.66h76.98l-9.62 16.66H45.67l-11.54-20zM57.21 120H22.58l9.63-16.67h19.25l-38.5-66.67h19.25l9.62 16.67L68.78 100l-11.55 20Zm61.59-33.34-9.62-16.67-38.49 66.67-9.63-16.67 9.63-16.66 26.94-46.67h23.1l17.32 30z"/></svg>`;
  }
  if (k === 'opencode') {
    return `<svg style="${st}" viewBox="0 0 240 300" fill="none" aria-hidden="true"><path d="M180 240H60V120H180V240Z" fill="#94a3b8"/><path d="M180 60H60V240H180V60ZM240 300H0V0H240V300Z" fill="currentColor"/></svg>`;
  }
  if (k === 'pi') {
    return `<svg style="${st}" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M1 1H11.7692V7.9999H8.17942V11.4999H4.58982V15H1V1ZM4.58982 4.50005V7.9999H8.17942V4.50005H4.58982Z"/><path d="M11.7692 7.46154H15V15H11.7692V7.46154Z"/></svg>`;
  }
  return '';
}

export function agentModelShort(a) {
  const label = String(a?.model || '').trim();
  return label.length > 15 ? label.slice(0, 14) + '…' : label;
}

export function beeBadgeAvatar(colorIdx = 0, mode = 'working', provider = '') {
  const idx = Math.abs(Number(colorIdx) || 0) % 6;
  const pIcon = providerIconSvg(provider, 10.5);
  const badge = pIcon
    ? `<span class="kb-bee-provider-badge" title="${_esc(providerLabel(provider))}">${pIcon}</span>`
    : '';
  return `<div class="kb-bee-avatar kb-bee-${idx}">${beeSvg(idx, mode)}${badge}</div>`;
}

export function beeStatusBadge(mode = 'working', zh = true) {
  if (mode === 'resting') {
    return `<span class="kb-bee-status is-resting">${zh ? '休息中' : 'Resting'}</span>`;
  }
  return `<span class="kb-bee-status is-working"><span class="kb-bee-dot"></span>${zh ? '工作中' : 'Working'}</span>`;
}

export function agentDisplayName(a) {
  return String(a?.display_name || a?.agent_id || 'agent').trim().replace(/^@+/, '');
}

export function agentShortName(a) {
  const label = agentDisplayName(a);
  return label.length > 15 ? label.slice(0, 14) + '…' : label;
}

export function honeyPotSvg(size = 15) {
  const s = Math.max(10, Number(size) || 15);
  return `<svg class="kb-honey-svg" style="width:${s}px;height:${s}px" viewBox="0 0 32 32" aria-hidden="true">
    <path d="M8.6 11.6 C5.3 13.6 4.7 19.0 6.4 23.7 C7.7 27.2 11.2 28.9 16 28.9 C20.8 28.9 24.3 27.2 25.6 23.7 C27.3 19.0 26.7 13.6 23.4 11.6 Z" fill="#f59e0b" stroke="#1e2430" stroke-width="1.75" stroke-linejoin="round"/>
    <path d="M7.6 23.2 C9.2 26.5 12.2 27.8 16 27.8 C19.8 27.8 22.8 26.5 24.4 23.2 C22.1 25.0 19.2 25.8 16 25.8 C12.8 25.8 9.9 25.0 7.6 23.2 Z" fill="#d97706" opacity=".42"/>
    <ellipse cx="10.9" cy="20.0" rx="2.0" ry="3.8" transform="rotate(-14 10.9 20.0)" fill="#fef3c7" opacity=".76"/>
    <path d="M9.6 10.2 C9.6 14.0 11.8 14.6 12.6 13.0 C13.3 11.6 14.9 12.0 15.3 14.4 C15.7 16.9 18.1 16.9 18.5 14.4 C18.9 12.2 20.6 11.6 21.4 15.7 C21.9 18.1 24.1 17.7 23.7 14.7 C23.4 12.6 22.9 11.2 22.3 10.2 Z" fill="#fbbf24" stroke="#1e2430" stroke-width="1.4" stroke-linejoin="round"/>
    <rect x="7.8" y="6.1" width="16.4" height="4.5" rx="2.2" fill="#fde68a" stroke="#1e2430" stroke-width="1.6"/>
    <ellipse cx="16" cy="6.1" rx="6.6" ry="2.0" fill="#fbbf24" stroke="#1e2430" stroke-width="1.4"/>
  </svg>`;
}

export function humanIconSvg(size = 14) {
  const s = Math.max(10, Number(size) || 14);
  return `<svg class="kb-human-ico-svg" style="width:${s}px;height:${s}px" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="7.6" r="4.1" fill="currentColor" opacity=".22" stroke="currentColor" stroke-width="1.85"/>
    <path d="M4.5 20.2 C4.9 15.8 7.9 13.4 12 13.4 C16.1 13.4 19.1 15.8 19.5 20.2 Z" fill="currentColor" opacity=".18" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round"/>
  </svg>`;
}

export function shortWorktree(wt) {
  const s = String(wt || '').trim();
  if (!s) return '';
  const hostMatch = s.match(/^([^:/]+):(.+)$/);
  const host = hostMatch ? hostMatch[1] + ':' : '';
  const p = hostMatch ? hostMatch[2] : s;
  const parts = p.split('/').filter(Boolean);
  if (parts.length <= 2) return s;
  return `${host}…/${parts.slice(-2).join('/')}`;
}
