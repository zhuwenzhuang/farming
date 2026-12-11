import { useEffect, useRef, useState } from 'react'

export type QuantumModelKind =
  | 'neon'
  | 'carbon'
  | 'hydrogen'
  | 'element'
  | 'molecule'
  | 'opus'
  | 'sonnet'
  | 'generic'

export interface QuantumModelInput {
  value: string
  label: string
}

export interface QuantumScopeState {
  kind: QuantumModelKind
  badge: string
  indexBadge: string
  coreSymbol: string
  tagEn: string
  tagZh: string
  configEn: string
  configZh: string
  energyLabel: string
  ceilingLabel: string
  energyPercent: number
  visualMode: string
  neonGlow: boolean
  moleculeNodes?: number
  effortTier: 0 | 1 | 2 | 3
}

interface ExtraElementMeta {
  z: number
  symbol: string
  ie: number
  shells: number[]
  configs: [string, string, string, string]
}

const EXTRA_ELEMENTS: Array<{ pattern: RegExp; meta: ExtraElementMeta }> = [
  { pattern: /\bhelium\b/i, meta: { z: 2, symbol: 'He', ie: 24.59, shells: [2], configs: ['1s²', '1s¹ 2s¹', '1s¹ 2p¹', '1s¹ 3d¹'] } },
  { pattern: /\blithium\b/i, meta: { z: 3, symbol: 'Li', ie: 5.39, shells: [2, 1], configs: ['2s¹', '2p¹', '3s¹', '3d¹'] } },
  { pattern: /\bboron\b/i, meta: { z: 5, symbol: 'B', ie: 8.30, shells: [2, 3], configs: ['2s² 2p¹', '2s¹ 2p²', '2s² 3s¹', '2s² 3d¹'] } },
  { pattern: /\bnitrogen\b/i, meta: { z: 7, symbol: 'N', ie: 14.53, shells: [2, 5], configs: ['2s² 2p³', '2s² 2p³*', '2p² 3s¹', '2p² 3d¹'] } },
  { pattern: /\boxygen\b/i, meta: { z: 8, symbol: 'O', ie: 13.62, shells: [2, 6], configs: ['2s² 2p⁴', '2s² 2p⁴*', '2p³ 3s¹', '2p³ 3d¹'] } },
  { pattern: /\bfluorine\b/i, meta: { z: 9, symbol: 'F', ie: 17.42, shells: [2, 7], configs: ['2s² 2p⁵', '2p⁴ 3s¹', '2p⁴ 3p¹', '2p⁴ 3d¹'] } },
  { pattern: /\bargon\b/i, meta: { z: 18, symbol: 'Ar', ie: 15.76, shells: [2, 8, 8], configs: ['3s² 3p⁶', '3p⁵ 4s¹', '3p⁵ 4p¹', '3p⁵ 4d¹'] } },
]

function combinedIdentity(model: QuantumModelInput) {
  return `${model.value} ${model.label}`
}

function matchExtraElement(model: QuantumModelInput): ExtraElementMeta | null {
  const text = combinedIdentity(model)
  for (const entry of EXTRA_ELEMENTS) {
    if (entry.pattern.test(text)) return entry.meta
  }
  return null
}

export function isQuantumElementCatalog(models: QuantumModelInput[]): boolean {
  return models.some(model => {
    const text = combinedIdentity(model)
    if (/\b(neon|carbon|hydrogen)\b/i.test(text)) return true
    return /\bgemini\b/i.test(text) && matchExtraElement(model) !== null
  })
}

export function resolveEffortTier(effortValue: string, effortIndex: number, effortCount: number): 0 | 1 | 2 | 3 {
  const normalized = effortValue.trim().toLowerCase()
  if (normalized === 'none' || normalized === 'minimal' || normalized === 'low') return 0
  if (normalized === 'medium' || normalized === 'med' || normalized === 'default') return 1
  if (normalized === 'high') return 2
  if (normalized === 'xhigh' || normalized === 'extra' || normalized === 'max' || normalized === 'ultra' || normalized === 'extreme') return 3
  if (effortCount <= 1) return 1
  const scaled = Math.round((Math.max(0, effortIndex) / Math.max(1, effortCount - 1)) * 3)
  return Math.max(0, Math.min(3, scaled)) as 0 | 1 | 2 | 3
}

export interface OrchestratorGroupedRow<T extends QuantumModelInput> {
  id: string
  shortLabel: string
  base: T | null
  orchestrator: T | null
}

function normalizeVersionedOrchestratorKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/^(?:gemini|gpt|claude)[-\s]+/i, '')
    .replace(/[^a-z0-9.]+/g, ' ')
    .trim()
}

function normalizeUnversionedOrchestratorKey(text: string): string {
  return normalizeVersionedOrchestratorKey(text)
    .replace(/^\d+(?:\.\d+)?\s+/, '')
    .trim()
}

function extractOrchestratorTarget(model: QuantumModelInput): string | null {
  const fromParens = model.label.trim().match(/^orchestrator\s*\(([^)]+)\)$/i)?.[1]?.trim()
  if (fromParens) return fromParens
  if (!/\borchestrator\b/i.test(model.label)) return null
  const stripped = model.label.trim().replace(/^orchestrator[\s:-]*/i, '').trim()
  return stripped || null
}

export function groupOrchestratorMatrixRows<T extends QuantumModelInput & { shortLabel: string }>(
  rows: T[],
): { rows: Array<OrchestratorGroupedRow<T>>; hasOrchestrator: boolean } {
  const orchIndices = new Set<number>()
  const baseEntries: Array<{
    row: T
    versionedKey: string
    shortVersionedKey: string
    unversionedKey: string
    shortUnversionedKey: string
  }> = []

  rows.forEach((row, index) => {
    if (extractOrchestratorTarget(row) !== null) {
      orchIndices.add(index)
    } else {
      baseEntries.push({
        row,
        versionedKey: normalizeVersionedOrchestratorKey(row.label),
        shortVersionedKey: normalizeVersionedOrchestratorKey(row.shortLabel),
        unversionedKey: normalizeUnversionedOrchestratorKey(row.label),
        shortUnversionedKey: normalizeUnversionedOrchestratorKey(row.shortLabel),
      })
    }
  })

  if (orchIndices.size === 0) {
    return {
      rows: rows.map(row => ({ id: row.value, shortLabel: row.shortLabel, base: row, orchestrator: null })),
      hasOrchestrator: false,
    }
  }

  const matchedOrchestrators = new Map<string, T>()
  const standaloneOrchestrators: Array<{ insertIndex: number; row: T; targetLabel: string }> = []

  rows.forEach((row, index) => {
    if (!orchIndices.has(index)) return
    const rawTarget = extractOrchestratorTarget(row) || row.shortLabel
    const targetVersionedKey = normalizeVersionedOrchestratorKey(rawTarget)
    const targetUnversionedKey = normalizeUnversionedOrchestratorKey(rawTarget)
    const targetHasVersion = targetVersionedKey !== targetUnversionedKey
    const available = baseEntries.filter(candidate => !matchedOrchestrators.has(candidate.row.value))

    // Prefer exact version-preserving match so e.g. "Orchestrator (Gemini 4 Neon)"
    // binds to "Gemini 4 Neon" rather than an earlier "Gemini 3 Neon".
    const versionedMatches = available.filter(candidate => (
      candidate.versionedKey === targetVersionedKey
      || candidate.shortVersionedKey === targetVersionedKey
    ))
    let match = versionedMatches.length === 1 ? versionedMatches[0] : undefined
    if (!match && !targetHasVersion) {
      // Only fall back to versionless matching when there is a single unambiguous base.
      const unversionedMatches = available.filter(candidate => (
        candidate.unversionedKey === targetUnversionedKey
        || candidate.shortUnversionedKey === targetUnversionedKey
        || candidate.unversionedKey.endsWith(` ${targetUnversionedKey}`)
        || targetUnversionedKey.endsWith(` ${candidate.unversionedKey}`)
      ))
      if (unversionedMatches.length === 1) match = unversionedMatches[0]
    }

    if (match) {
      matchedOrchestrators.set(match.row.value, row)
    } else {
      const compactTarget = rawTarget
        .replace(/^(?:gemini|gpt|claude)[-\s]+/i, '')
        .trim() || row.shortLabel
      standaloneOrchestrators.push({ insertIndex: index, row, targetLabel: compactTarget })
    }
  })

  const grouped: Array<OrchestratorGroupedRow<T>> = []
  const standaloneByIndex = new Map(standaloneOrchestrators.map(item => [item.insertIndex, item]))
  rows.forEach((row, index) => {
    if (!orchIndices.has(index)) {
      grouped.push({
        id: row.value,
        shortLabel: row.shortLabel,
        base: row,
        orchestrator: matchedOrchestrators.get(row.value) ?? null,
      })
      return
    }
    const standalone = standaloneByIndex.get(index)
    if (standalone) {
      grouped.push({
        id: row.value,
        shortLabel: standalone.targetLabel,
        base: null,
        orchestrator: row,
      })
    }
  })

  return { rows: grouped, hasOrchestrator: true }
}

export function resolveQuantumScopeState(
  model: QuantumModelInput,
  effortValue: string,
  effortIndex: number,
  effortCount: number,
  maxEffortTier?: 0 | 1 | 2 | 3,
): QuantumScopeState {
  const text = combinedIdentity(model)
  const tier = resolveEffortTier(effortValue, effortIndex, effortCount)
  const ceilingTier = maxEffortTier !== undefined
    ? (Math.max(tier, maxEffortTier) as 0 | 1 | 2 | 3)
    : (effortCount > 0
      ? (Math.max(tier, Math.min(3, effortCount - 1)) as 0 | 1 | 2 | 3)
      : 3)
  const stepPercent = effortCount <= 1
    ? 100
    : Math.round((Math.max(0, Math.min(effortIndex, effortCount - 1)) / (effortCount - 1)) * 100)
  const stepLabel = `${Math.min(effortCount, Math.max(1, effortIndex + 1))} / ${Math.max(1, effortCount)}`

  if (/\borchestrator\b/i.test(text)) {
    const nodes = 3
    const autoEffort = effortCount === 0 || !effortValue
    const effectiveTier = autoEffort ? 2 : tier
    const tagsZh = ['轻度路由', '协作编排', '多核协同', '全量并行'] as const
    const tagsEn = ['Light Route', 'Coordinated', 'Multi-Agent', 'Full Swarm'] as const
    const extraElement = matchExtraElement(model)
    const elementSym = /\bneon\b/i.test(text)
      ? 'Ne'
      : /\bcarbon\b/i.test(text)
        ? 'C'
        : /\bhydrogen\b/i.test(text)
          ? 'H'
          : (extraElement?.symbol || '')
    const elementZ = /\bneon\b/i.test(text)
      ? '10'
      : /\bcarbon\b/i.test(text)
        ? '6'
        : /\bhydrogen\b/i.test(text)
          ? '1'
          : (extraElement ? String(extraElement.z) : '◈')
    const cfgZh = elementSym
      ? `多核共价 · ${elementSym}`
      : '三核共价环'
    const cfgEn = elementSym ? `Covalent · ${elementSym}` : '3-Node Covalent'
    return {
      kind: 'molecule',
      badge: elementSym ? `Mol · ${elementSym}` : 'Mol-3',
      indexBadge: elementZ,
      coreSymbol: elementSym,
      tagEn: tagsEn[effectiveTier],
      tagZh: tagsZh[effectiveTier],
      configEn: cfgEn,
      configZh: cfgZh,
      energyLabel: autoEffort ? '' : stepLabel,
      ceilingLabel: autoEffort ? '' : `n=${tier + 1}`,
      energyPercent: autoEffort ? -1 : stepPercent,
      visualMode: `mol-${nodes}-${effectiveTier}`,
      neonGlow: elementSym === 'Ne' && effectiveTier >= 2,
      moleculeNodes: nodes,
      effortTier: effectiveTier,
    }
  }

  if (/\bneon\b/i.test(text)) {
    const levels = [
      { tagZh: '闭壳基态', tagEn: 'Closed Shell', config: '2s² 2p⁶', eV: 0.00, glow: false },
      { tagZh: '亚稳蓄能态', tagEn: 'Metastable 3s', config: '2p⁵ 3s¹', eV: 16.62, glow: false },
      { tagZh: '霓虹辐射态', tagEn: 'Neon 3p Glow', config: '2p⁵ 3p¹', eV: 18.60, glow: true },
      { tagZh: '高激发放电', tagEn: 'Rydberg Discharge', config: '2p⁵ 4s/3d', eV: 20.30, glow: true },
    ] as const
    const st = levels[tier]
    const maxEv = levels[ceilingTier]!.eV || 20.30
    return {
      kind: 'neon',
      badge: '10 Ne',
      indexBadge: '10',
      coreSymbol: 'Ne',
      tagEn: st.tagEn,
      tagZh: st.tagZh,
      configEn: st.config,
      configZh: st.config,
      energyLabel: `${st.eV.toFixed(2)} eV`,
      ceilingLabel: `n=${tier + 1}`,
      energyPercent: Math.round((st.eV / maxEv) * 100),
      visualMode: `ne-${tier}`,
      neonGlow: st.glow,
      effortTier: tier,
    }
  }

  if (/\bcarbon\b/i.test(text)) {
    const levels = [
      { tagZh: '静息基态', tagEn: 'Ground ³P', config: '2s² 2p²', eV: 0.00 },
      { tagZh: '同壳重排态', tagEn: 'Excited ¹D/¹S', config: '2s² 2p²*', eV: 2.68 },
      { tagZh: '四价觉醒态', tagEn: 'Valence sp³', config: '2s¹ 2p³', eV: 4.18 },
      { tagZh: '里德堡高轨', tagEn: 'Rydberg 3d', config: '2p¹ 3d¹', eV: 9.70 },
    ] as const
    const st = levels[tier]
    const maxEv = levels[ceilingTier]!.eV || 9.70
    return {
      kind: 'carbon',
      badge: '6 C',
      indexBadge: '6',
      coreSymbol: 'C',
      tagEn: st.tagEn,
      tagZh: st.tagZh,
      configEn: st.config,
      configZh: st.config,
      energyLabel: `${st.eV.toFixed(2)} eV`,
      ceilingLabel: `n=${tier + 1}`,
      energyPercent: Math.round((st.eV / maxEv) * 100),
      visualMode: `c-${tier}`,
      neonGlow: false,
      effortTier: tier,
    }
  }

  if (/\bhydrogen\b/i.test(text)) {
    const levels = [
      { tagZh: '紧致基态', tagEn: 'Ground 1s', config: '1s¹', eV: 0.00 },
      { tagZh: '双瓣激发态', tagEn: 'Excited 2p', config: '2p¹', eV: 10.20 },
      { tagZh: '四叶瓣态', tagEn: 'Excited 3d', config: '3d¹', eV: 12.09 },
      { tagZh: '膨胀里德堡', tagEn: 'Rydberg 4f', config: '4f¹', eV: 12.75 },
    ] as const
    const st = levels[tier]
    const maxEv = levels[ceilingTier]!.eV || 12.75
    return {
      kind: 'hydrogen',
      badge: '1 H',
      indexBadge: '1',
      coreSymbol: 'H',
      tagEn: st.tagEn,
      tagZh: st.tagZh,
      configEn: st.config,
      configZh: st.config,
      energyLabel: `${st.eV.toFixed(2)} eV`,
      ceilingLabel: `n=${tier + 1}`,
      energyPercent: Math.round((st.eV / maxEv) * 100),
      visualMode: `h-${tier}`,
      neonGlow: false,
      effortTier: tier,
    }
  }

  const extra = matchExtraElement(model)
  if (extra) {
    const fractions = [0, 0.55, 0.78, 0.92] as const
    const tagsZh = ['基态', '第一激发态', '核心激发态', '里德堡高轨'] as const
    const tagsEn = ['Ground State', '1st Excited', 'Active Excited', 'Rydberg Shell'] as const
    const eV = extra.ie * fractions[tier]
    const maxFraction = fractions[ceilingTier] || 0.92
    return {
      kind: 'element',
      badge: `${extra.z} ${extra.symbol}`,
      indexBadge: String(extra.z),
      coreSymbol: extra.symbol,
      tagEn: tagsEn[tier],
      tagZh: tagsZh[tier],
      configEn: extra.configs[tier],
      configZh: extra.configs[tier],
      energyLabel: `${eV.toFixed(2)} eV`,
      ceilingLabel: `n=${tier + 1}`,
      energyPercent: Math.round((fractions[tier] / maxFraction) * 100),
      visualMode: `el-${tier}`,
      neonGlow: false,
      effortTier: tier,
    }
  }

  if (/\bopus\b/i.test(text)) {
    const tagsZh = ['基频乐章', '复调谐振', '交响深思', '全谱共振'] as const
    const tagsEn = ['Fundamental', 'Polyphonic', 'Symphonic', 'Full Harmonic'] as const
    return {
      kind: 'opus',
      badge: 'Opus',
      indexBadge: '∿',
      coreSymbol: '',
      tagEn: tagsEn[tier],
      tagZh: tagsZh[tier],
      configEn: `Harmonic ${tier + 1}`,
      configZh: `谐波 ${tier + 1}`,
      energyLabel: stepLabel,
      ceilingLabel: '',
      energyPercent: stepPercent,
      visualMode: `opus-${tier}`,
      neonGlow: false,
      effortTier: tier,
    }
  }

  if (/\bsonnet\b/i.test(text)) {
    const tagsZh = ['轻快节拍', '均衡韵律', '精密推演', '高密精炼'] as const
    const tagsEn = ['Cadence', 'Balanced', 'Measured', 'Distilled'] as const
    return {
      kind: 'sonnet',
      badge: 'Sonnet',
      indexBadge: '∿',
      coreSymbol: '',
      tagEn: tagsEn[tier],
      tagZh: tagsZh[tier],
      configEn: `Stanza ${tier + 1}`,
      configZh: `韵律 ${tier + 1}`,
      energyLabel: stepLabel,
      ceilingLabel: '',
      energyPercent: stepPercent,
      visualMode: `sonnet-${tier}`,
      neonGlow: false,
      effortTier: tier,
    }
  }

  const tagsZh = ['基态', '标准态', '深度态', '高能态'] as const
  const tagsEn = ['Ground', 'Standard', 'Deep', 'Peak'] as const
  return {
    kind: 'generic',
    badge: model.label.trim().slice(0, 6) || 'Model',
    indexBadge: '·',
    coreSymbol: '',
    tagEn: tagsEn[tier],
    tagZh: tagsZh[tier],
    configEn: `Shell n=${tier + 1}`,
    configZh: `能级 n=${tier + 1}`,
    energyLabel: stepLabel,
    ceilingLabel: '',
    energyPercent: stepPercent,
    visualMode: `gen-${tier}`,
    neonGlow: false,
    effortTier: tier,
  }
}

interface ScopePalette {
  fg: string
  muted: string
  card: string
  graphite: string
  line: string
  neon: string
  balmer: string
}

function resolveCanvasPalette(host: HTMLElement): ScopePalette {
  const probe = document.createElement('span')
  probe.style.position = 'absolute'
  probe.style.visibility = 'hidden'
  probe.style.pointerEvents = 'none'
  host.appendChild(probe)
  const read = (expr: string, fallback: string) => {
    probe.style.color = expr
    return getComputedStyle(probe).color || fallback
  }
  const palette: ScopePalette = {
    fg: read('var(--code-text)', 'rgb(36, 41, 47)'),
    muted: read('var(--code-text-muted)', 'rgb(110, 118, 129)'),
    card: read('var(--code-bg-raised)', 'rgb(255, 255, 255)'),
    graphite: read('color-mix(in srgb, var(--code-text) 62%, var(--code-bg-raised))', 'rgb(112, 112, 108)'),
    line: read('color-mix(in srgb, var(--code-text) 16%, transparent)', 'rgba(36, 41, 47, 0.16)'),
    neon: read('var(--matrix-neon, var(--code-warning))', 'rgb(232, 107, 58)'),
    balmer: read('var(--matrix-danger, var(--code-danger))', 'rgb(207, 34, 46)'),
  }
  probe.remove()
  return palette
}

const CANVAS_SIZE = 126
const CX = CANVAS_SIZE / 2
const CY = CANVAS_SIZE / 2

function drawPolar(
  ctx: CanvasRenderingContext2D,
  petals: number,
  maxR: number,
  offset: number,
  pow: number,
  fill: string,
  stroke: string,
  fa: number,
  sa: number,
) {
  ctx.save()
  ctx.beginPath()
  const steps = 128
  for (let i = 0; i <= steps; i++) {
    const th = (i / steps) * Math.PI * 2
    const r = maxR * Math.pow(Math.abs(Math.cos(petals * th + offset)), pow)
    const x = CX + Math.cos(th) * r
    const y = CY + Math.sin(th) * r
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
  ctx.fillStyle = fill
  ctx.globalAlpha = fa
  ctx.fill()
  ctx.strokeStyle = stroke
  ctx.globalAlpha = sa
  ctx.lineWidth = 1.25
  ctx.stroke()
  ctx.restore()
}

function drawCloud(ctx: CanvasRenderingContext2D, r: number, color: string, alpha: number) {
  const gradient = ctx.createRadialGradient(CX, CY, 1, CX, CY, r)
  gradient.addColorStop(0, color)
  gradient.addColorStop(0.6, color)
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.fillStyle = gradient
  ctx.beginPath()
  ctx.arc(CX, CY, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawDots(
  ctx: CanvasRenderingContext2D,
  r: number,
  count: number,
  angle0: number,
  dotR: number,
  color: string,
  alpha: number,
) {
  for (let i = 0; i < count; i++) {
    const angle = angle0 + (i * Math.PI * 2) / count
    ctx.save()
    ctx.fillStyle = color
    ctx.globalAlpha = alpha
    ctx.beginPath()
    ctx.arc(CX + Math.cos(angle) * r, CY + Math.sin(angle) * r, dotR, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
}

function renderScopeFrame(
  ctx: CanvasRenderingContext2D,
  scope: QuantumScopeState,
  ink: ScopePalette,
  phase: number,
  reducedMotion: boolean,
) {
  ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE)
  const pulse = reducedMotion ? 0 : Math.sin(phase * 2.1) * 1.6
  const mode = scope.visualMode
  const tier = scope.effortTier

  // Precision reticle + outer compass ticks
  ctx.save()
  ctx.strokeStyle = ink.line
  ctx.lineWidth = 1
  ctx.setLineDash([2, 3])
  ctx.beginPath()
  ctx.moveTo(9, CY)
  ctx.lineTo(CANVAS_SIZE - 9, CY)
  ctx.moveTo(CX, 9)
  ctx.lineTo(CX, CANVAS_SIZE - 9)
  ctx.stroke()
  ctx.setLineDash([])
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI * 2) / 12
    const inner = i % 3 === 0 ? 55 : 57
    ctx.beginPath()
    ctx.moveTo(CX + Math.cos(a) * inner, CY + Math.sin(a) * inner)
    ctx.lineTo(CX + Math.cos(a) * 60, CY + Math.sin(a) * 60)
    ctx.stroke()
  }
  ctx.restore()

  if (mode.startsWith('ne-')) {
    if (mode === 'ne-0') {
      drawCloud(ctx, 35, ink.graphite, 0.14)
      ctx.save()
      ctx.strokeStyle = ink.graphite
      ctx.lineWidth = 1.25
      ctx.beginPath()
      ctx.arc(CX, CY, 20, 0, Math.PI * 2)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(CX, CY, 34, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
      drawDots(ctx, 20, 2, -phase * 0.5, 2.0, ink.fg, 0.55)
      drawDots(ctx, 34, 8, phase * 0.35, 2.3, ink.fg, 0.82)
    } else if (mode === 'ne-1') {
      drawCloud(ctx, 46, ink.neon, 0.12)
      ctx.save()
      ctx.strokeStyle = ink.graphite
      ctx.globalAlpha = 0.48
      ctx.lineWidth = 1.15
      ctx.beginPath()
      ctx.arc(CX, CY, 29, 0, Math.PI * 2)
      ctx.stroke()
      ctx.strokeStyle = ink.neon
      ctx.globalAlpha = 0.68
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(CX, CY, 45 + pulse * 0.6, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
      drawDots(ctx, 29, 7, -phase * 0.6, 2.0, ink.fg, 0.6)
      drawDots(ctx, 45 + pulse * 0.6, 1, phase * 1.1, 3.0, ink.fg, 0.95)
    } else if (mode === 'ne-2') {
      drawCloud(ctx, 52, ink.neon, 0.22)
      ctx.save()
      ctx.strokeStyle = ink.graphite
      ctx.globalAlpha = 0.46
      ctx.lineWidth = 1.15
      ctx.beginPath()
      ctx.arc(CX, CY, 27, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
      drawPolar(ctx, 1, 50 + pulse, phase * 0.2, 1.45, ink.neon, ink.neon, 0.23, 0.78)
      drawDots(ctx, 27, 7, -phase * 0.8, 1.9, ink.fg, 0.6)
      drawDots(ctx, 49, 1, phase * 1.4, 3.0, ink.fg, 0.95)
    } else {
      drawCloud(ctx, 56, ink.neon, 0.28)
      drawPolar(ctx, 2, 51 + pulse, phase * 0.18, 1.4, ink.neon, ink.neon, 0.18, 0.68)
      ctx.save()
      ctx.strokeStyle = ink.neon
      ctx.globalAlpha = 0.65
      ctx.lineWidth = 1.25
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.arc(CX, CY, 53, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
      drawDots(ctx, 26, 7, -phase, 1.8, ink.fg, 0.55)
      drawDots(ctx, 53, 1, phase * 1.9, 3.0, ink.fg, 0.95)
    }
  } else if (mode.startsWith('c-')) {
    if (mode === 'c-0') {
      drawCloud(ctx, 25, ink.graphite, 0.16)
      drawPolar(ctx, 1, 35, 0, 1.6, ink.graphite, ink.fg, 0.16, 0.55)
      drawDots(ctx, 19, 2, -phase * 0.8, 2.0, ink.fg, 0.55)
      drawDots(ctx, 33, 2, phase * 0.7, 2.5, ink.fg, 0.85)
    } else if (mode === 'c-1') {
      drawPolar(ctx, 1, 39 + pulse, 0, 1.5, ink.graphite, ink.fg, 0.15, 0.56)
      drawPolar(ctx, 1, 39 - pulse, Math.PI / 2, 1.5, ink.graphite, ink.fg, 0.15, 0.56)
      drawDots(ctx, 37, 4, phase * 0.95, 2.4, ink.fg, 0.85)
    } else if (mode === 'c-2') {
      drawPolar(ctx, 2, 48 + pulse, Math.PI / 4, 1.7, ink.graphite, ink.fg, 0.22, 0.78)
      drawDots(ctx, 19, 2, -phase * 1.1, 1.9, ink.fg, 0.55)
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2
        ctx.save()
        ctx.fillStyle = ink.fg
        ctx.beginPath()
        ctx.arc(CX + Math.cos(a) * 45, CY + Math.sin(a) * 45, 2.9, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }
    } else {
      drawCloud(ctx, 26, ink.graphite, 0.18)
      drawPolar(ctx, 2, 32, 0, 1.5, ink.graphite, ink.muted, 0.12, 0.42)
      ctx.save()
      ctx.strokeStyle = ink.graphite
      ctx.lineWidth = 1.4
      ctx.setLineDash([4, 3])
      ctx.beginPath()
      ctx.arc(CX, CY, 52, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
      drawDots(ctx, 23, 3, -phase, 2.0, ink.fg, 0.58)
      drawDots(ctx, 52, 1, phase * 1.4, 3.0, ink.fg, 0.95)
    }
  } else if (mode.startsWith('h-')) {
    if (mode === 'h-0') {
      drawCloud(ctx, 25 + pulse * 0.4, ink.graphite, 0.22)
      ctx.save()
      ctx.strokeStyle = ink.graphite
      ctx.lineWidth = 1.25
      ctx.beginPath()
      ctx.arc(CX, CY, 22, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
      drawDots(ctx, 22, 1, phase * 1.1, 2.9, ink.fg, 0.9)
    } else if (mode === 'h-1') {
      drawPolar(ctx, 1, 41 + pulse, 0, 1.5, ink.graphite, ink.fg, 0.18, 0.64)
      drawDots(ctx, 39, 1, phase * 1.3, 2.9, ink.fg, 0.88)
    } else if (mode === 'h-2') {
      drawCloud(ctx, 48, ink.balmer, 0.12)
      drawPolar(ctx, 2, 48 + pulse, Math.PI / 4, 1.4, ink.graphite, ink.fg, 0.17, 0.64)
      ctx.save()
      ctx.strokeStyle = ink.balmer
      ctx.globalAlpha = 0.42
      ctx.lineWidth = 1.15
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.arc(CX, CY, 50, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
    } else {
      drawCloud(ctx, 53, ink.balmer, 0.14)
      drawPolar(ctx, 3, 53 + pulse, phase * 0.12, 1.3, ink.graphite, ink.fg, 0.15, 0.6)
      drawDots(ctx, 53, 1, phase * 0.85, 2.9, ink.fg, 0.92)
    }
  } else if (mode.startsWith('mol-')) {
    const n = scope.moleculeNodes || 3
    const r = 23 + tier * 6
    const pts: Array<{ x: number; y: number }> = []
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / n + phase * (0.28 + tier * 0.08)
      pts.push({ x: CX + Math.cos(a) * r, y: CY + Math.sin(a) * r })
    }
    ctx.save()
    ctx.strokeStyle = ink.graphite
    ctx.lineWidth = 1.25 + tier * 0.18
    ctx.globalAlpha = 0.55 + tier * 0.1
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        ctx.beginPath()
        ctx.moveTo(pts[i]!.x, pts[i]!.y)
        ctx.lineTo(pts[j]!.x, pts[j]!.y)
        ctx.stroke()
      }
    }
    ctx.restore()

    ctx.save()
    ctx.strokeStyle = ink.line
    ctx.lineWidth = 1.05
    ctx.beginPath()
    ctx.arc(CX, CY, r + 10, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
    drawDots(ctx, r + 10, tier + 1, -phase * 1.15, 2.4, ink.fg, 0.85)

    for (const p of pts) {
      ctx.save()
      ctx.fillStyle = ink.card
      ctx.strokeStyle = ink.graphite
      ctx.lineWidth = 1.25
      ctx.beginPath()
      ctx.arc(p.x, p.y, 6, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    }
  } else if (mode.startsWith('opus-') || mode.startsWith('sonnet-')) {
    const isOpus = mode.startsWith('opus-')
    const layers = isOpus ? tier + 2 : tier + 1
    for (let k = 0; k < layers; k++) {
      const baseR = 20 + k * 9
      const amp = 2.4 + tier * 1.4
      const freq = isOpus ? k + 3 : k + 2
      ctx.save()
      ctx.beginPath()
      for (let i = 0; i <= 120; i++) {
        const th = (i / 120) * Math.PI * 2
        const r = baseR + Math.sin(freq * th + phase * (k % 2 === 0 ? 1.1 : -0.9)) * amp
        const x = CX + Math.cos(th) * r
        const y = CY + Math.sin(th) * r
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.closePath()
      ctx.strokeStyle = k === layers - 1 ? ink.fg : ink.graphite
      ctx.globalAlpha = k === layers - 1 ? 0.82 : 0.38
      ctx.lineWidth = 1.25
      ctx.stroke()
      ctx.restore()
    }
  } else {
    // Generic / additional period element concentric shells
    const radii = [22, 33, 44, 53]
    radii.forEach((r, idx) => {
      ctx.save()
      ctx.strokeStyle = idx === tier ? ink.fg : ink.line
      ctx.globalAlpha = idx === tier ? 0.82 : 0.6
      ctx.lineWidth = idx === tier ? 1.6 : 1
      ctx.beginPath()
      ctx.arc(CX, CY, r, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
    })
    drawDots(ctx, radii[tier]!, tier + 2, phase * 0.9, 2.7, ink.fg, 0.88)
  }

  // Porcelain core for atomic elements (and subtle center symbol for element-backed molecules)
  if (scope.coreSymbol) {
    const coreR = scope.kind === 'molecule' ? 10 : 12
    ctx.save()
    ctx.fillStyle = ink.card
    ctx.strokeStyle = scope.neonGlow ? ink.neon : ink.graphite
    ctx.lineWidth = 1.25
    ctx.beginPath()
    ctx.arc(CX, CY, coreR, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = ink.fg
    ctx.font = scope.kind === 'molecule'
      ? '600 10px system-ui, -apple-system, sans-serif'
      : '700 11px system-ui, -apple-system, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(scope.coreSymbol, CX, CY + 0.5)
    ctx.restore()
  }
}

export function ModelMatrixQuantumScope({
  scope,
  effortLabel,
  preview,
  paused,
  language,
}: {
  scope: QuantumScopeState
  effortLabel: string
  preview: boolean
  paused: boolean
  language: 'en' | 'zh'
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const scopeRef = useRef(scope)
  scopeRef.current = scope
  const [reducedMotion, setReducedMotion] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ))

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReducedMotion(media.matches)
    onChange()
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  const isZh = language === 'zh'
  const tag = isZh ? scope.tagZh : scope.tagEn
  const config = isZh ? scope.configZh : scope.configEn

  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = CANVAS_SIZE * dpr
    canvas.height = CANVAS_SIZE * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    let ink = resolveCanvasPalette(container)
    let phase = 0
    let lastTs = performance.now()
    let frameId: number | null = null

    const drawStatic = () => {
      renderScopeFrame(ctx, scopeRef.current, ink, phase, true)
    }

    const observer = new MutationObserver(() => {
      ink = resolveCanvasPalette(container)
      if (reducedMotion || paused) drawStatic()
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-appearance', 'class', 'style'] })
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-appearance', 'class', 'style'] })

    if (reducedMotion || paused) {
      drawStatic()
      return () => observer.disconnect()
    }

    const tick = (ts: number) => {
      const dt = Math.min((ts - lastTs) / 1000, 0.05)
      lastTs = ts
      phase += dt * 0.85
      renderScopeFrame(ctx, scopeRef.current, ink, phase, false)
      frameId = window.requestAnimationFrame(tick)
    }
    frameId = window.requestAnimationFrame(tick)

    return () => {
      observer.disconnect()
      if (frameId !== null) window.cancelAnimationFrame(frameId)
    }
  }, [paused, reducedMotion])

  // Redraw immediately on scope state change when paused/reduced-motion
  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    if (paused || reducedMotion) {
      renderScopeFrame(ctx, scope, resolveCanvasPalette(container), 0, true)
    }
  }, [scope, paused, reducedMotion])

  return (
    <div
      ref={containerRef}
      className={`code-model-matrix-scope ${scope.neonGlow ? 'is-neon-glow' : ''}`}
      data-testid="code-model-matrix-scope"
      data-quantum-kind={scope.kind}
      data-quantum-mode={scope.visualMode}
      data-quantum-preview={preview ? 'true' : 'false'}
    >
      <div className="code-model-matrix-scope-head">
        <span className="code-model-matrix-scope-badge">{scope.badge}</span>
        {(effortLabel || scope.energyPercent < 0) && (
          <span className="code-model-matrix-scope-status">
            {effortLabel || (isZh ? '自动' : 'Auto')}
          </span>
        )}
      </div>
      <canvas
        ref={canvasRef}
        className="code-model-matrix-scope-canvas"
        width={CANVAS_SIZE}
        height={CANVAS_SIZE}
        aria-hidden="true"
      />
      <div className="code-model-matrix-scope-meta">
        <div className="code-model-matrix-scope-tag">{tag}</div>
        <div className="code-model-matrix-scope-config">{config}</div>
        {scope.energyPercent >= 0 && (
          <div className="code-model-matrix-scope-meter" aria-hidden="true">
            <span
              className="code-model-matrix-scope-meter-fill"
              style={{ width: `${scope.energyPercent}%` }}
            />
          </div>
        )}
        {(scope.energyLabel || scope.ceilingLabel) && (
          <div className="code-model-matrix-scope-energy">
            <span>{scope.energyLabel}</span>
            {scope.ceilingLabel && <span>{scope.ceilingLabel}</span>}
          </div>
        )}
      </div>
    </div>
  )
}
