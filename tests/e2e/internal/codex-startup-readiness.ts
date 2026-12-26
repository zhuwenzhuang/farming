// This seasonal overlay covers the ready screen. Only dismiss the exact TUI
// prompt, never select an option or persist a preference in a real Codex Home.
export function codexRecapPrompt(rendered: string): boolean {
  return /^\s*Your \d{4} Codex Recap\s*$/m.test(rendered)
    && /^\s*› Watch now\s*$/m.test(rendered)
    && /esc dismiss\s*·\s*type to continue/i.test(rendered)
}

// Only for a freshly launched Codex fixture, before any user turn or /clear.
// Codex 0.163 renders its Composer before SessionConfigured. Its completed
// new-session help is published after that event assigns the TUI thread ID.
export function freshCodexSessionConfigured(rendered: string, activity: string | undefined): boolean {
  if (activity !== 'idle' || codexRecapPrompt(rendered) || !/^\s*>_ OpenAI Codex \(v[^\n]+\)/m.test(rendered)
    || rendered.includes('Model selection is disabled until startup completes')) return false
  // 0.178 replaces the help block with a logo and an Agent navigation footer.
  // 0.180 can replace the logo with a quota advisory after account data arrives.
  const quotaHome = /^\s*⚠ Heads up, you have less than \d+% of your weekly limit left\. Run \/status for a breakdown\.\s*$/m.test(rendered)
    && /^\s*⚠ weekly limit: (?:only )?\d+% left · resets at .+ · \/status\s*$/m.test(rendered)
  const agentHome = /^\s*› Ask Codex to do anything\s*$/m.test(rendered)
    && /^\s*← for agents · \? for shortcuts(?:\s+⚠.*)?\s*$/m.test(rendered)
    && (quotaHome || /[\u2801-\u28ff]{6,}/u.test(rendered))
  return agentHome || rendered.includes('To get started, describe a task or try one of these commands:')
    && /^\s*\/status [-—] show current session configuration\s*$/m.test(rendered)
}
