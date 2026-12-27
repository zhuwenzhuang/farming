import { AgentBotGlyph, AgentSpeechBotGlyph, AgentChipGlyph, AgentSmartToyGlyph, AgentDroneGlyph, AgentManufacturingGlyph } from '../IconGlyphs'
import { agentIcon, eventTone } from './acp/acp-collaboration'

const glyphs = [AgentBotGlyph, AgentSpeechBotGlyph, AgentChipGlyph, AgentSmartToyGlyph, AgentDroneGlyph, AgentManufacturingGlyph]

export function CollaborationAgentIcon({ sessionId, slot }: { sessionId: string; slot?: number }) {
  const Glyph = glyphs[slot === undefined ? agentIcon(sessionId) : slot % glyphs.length] || AgentBotGlyph
  // Cycle through all shapes before reusing one with a different tone.
  const tone = slot === undefined ? eventTone(sessionId) : (slot + Math.floor(slot / glyphs.length)) % 4
  return <span className="code-collaboration-agent-icon" aria-hidden="true"
    style={{ color: `var(--code-collaboration-tone-${tone + 1})` }}><Glyph /></span>
}
