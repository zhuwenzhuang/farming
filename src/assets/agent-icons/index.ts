import bashColor from './color/bash.svg'
import bashMonochrome from './monochrome/bash.svg'
import claudeColor from './color/claude.svg'
import claudeCodeColor from './color/claude-code.svg'
import qoderColorMarkup from './color/qoder.svg?raw'
import zshColorMarkup from './color/zsh.svg?raw'
import opencodeDark from './dark/opencode.svg'
import qoderDarkMarkup from './dark/qoder.svg?raw'
import zshDarkMarkup from './dark/zsh.svg?raw'
import claudeCodeMonochrome from './monochrome/claude-code.svg'
import claudeMonochrome from './monochrome/claude.svg'
import opencodeMonochrome from './monochrome/opencode.svg'
import piMonochromeMarkup from './monochrome/pi.svg?raw'
import agyColorMarkup from './color/agy.svg?raw'
import agyMonochromeMarkup from './monochrome/agy.svg?raw'
import dshColorMarkup from './color/dsh.svg?raw'
import dshMonochromeMarkup from './monochrome/dsh.svg?raw'
import copilotColorMarkup from './color/copilot.svg?raw'
import copilotDarkMarkup from './dark/copilot.svg?raw'
import copilotMonochromeMarkup from './monochrome/copilot.svg?raw'
import qwenColorMarkup from './color/qwen.svg?raw'
import qwenMonochromeMarkup from './monochrome/qwen.svg?raw'
import qoderMonochromeMarkup from './monochrome/qoder.svg?raw'
import zshMonochromeMarkup from './monochrome/zsh.svg?raw'

export type AgentIconVariant = 'color' | 'monochrome'

function svgContents(markup: string) {
  const match = markup.match(/^<svg\b[^>]*>([\s\S]*)<\/svg>\s*$/)
  if (!match?.[1]) throw new Error('Agent icon asset must contain a non-empty SVG root')
  return match[1]
}

export const agentIconAssets = {
  bash: { color: bashColor, monochrome: bashMonochrome },
  claude: { color: claudeColor, monochrome: claudeMonochrome },
  'claude-code': { color: claudeCodeColor, monochrome: claudeCodeMonochrome },
  opencode: { dark: opencodeDark, monochrome: opencodeMonochrome },
} as const

export const inlineAgentIconMarkup = {
  agy: {
    color: svgContents(agyColorMarkup),
    monochrome: svgContents(agyMonochromeMarkup),
  },
  dsh: {
    color: svgContents(dshColorMarkup),
    monochrome: svgContents(dshMonochromeMarkup),
  },
  copilot: {
    color: svgContents(copilotColorMarkup),
    dark: svgContents(copilotDarkMarkup),
    monochrome: svgContents(copilotMonochromeMarkup),
  },
  pi: {
    color: svgContents(piMonochromeMarkup),
    monochrome: svgContents(piMonochromeMarkup),
  },
  qwen: {
    color: svgContents(qwenColorMarkup),
    monochrome: svgContents(qwenMonochromeMarkup),
  },
  qoder: {
    color: svgContents(qoderColorMarkup),
    dark: svgContents(qoderDarkMarkup),
    monochrome: svgContents(qoderMonochromeMarkup),
  },
  zsh: {
    color: svgContents(zshColorMarkup),
    dark: svgContents(zshDarkMarkup),
    monochrome: svgContents(zshMonochromeMarkup),
  },
} as const
