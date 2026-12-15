export type HarnessStageTab = 'traces' | 'proposals' | 'evals' | 'files'

export interface HarnessUrlState {
  scenario: string
  tab: HarnessStageTab
  traceId: string
  proposalId: string
  evalRunId: string
}

const VALID_TABS = new Set<HarnessStageTab>(['traces', 'proposals', 'evals', 'files'])

function parseTab(raw: string): HarnessStageTab | null {
  return VALID_TABS.has(raw as HarnessStageTab) ? (raw as HarnessStageTab) : null
}

export function parseHarnessUrlState(search: string, initialScenario = ''): HarnessUrlState {
  const params = new URLSearchParams(search)
  const scenario = initialScenario.trim() || (params.get('scenario') || '').trim() || 'all'
  const traceId = (params.get('trace') || '').trim()
  const proposalId = (params.get('proposal') || '').trim()
  const evalRunId = (params.get('eval') || '').trim()
  const explicitTab = parseTab((params.get('tab') || '').trim())

  let tab: HarnessStageTab = 'traces'
  if (explicitTab) {
    tab = explicitTab
  } else if (traceId) {
    tab = 'traces'
  } else if (proposalId) {
    tab = 'proposals'
  } else if (evalRunId) {
    tab = 'evals'
  }

  return {
    scenario,
    tab,
    traceId,
    proposalId,
    evalRunId,
  }
}

export function buildHarnessUrl(currentHref: string, state: HarnessUrlState): string {
  const url = new URL(currentHref)
  const scenario = state.scenario.trim()
  if (!scenario || scenario === 'all') url.searchParams.delete('scenario')
  else url.searchParams.set('scenario', scenario)

  if (state.tab === 'traces') url.searchParams.delete('tab')
  else url.searchParams.set('tab', state.tab)

  const traceId = state.traceId.trim()
  if (state.tab === 'traces' && traceId) url.searchParams.set('trace', traceId)
  else url.searchParams.delete('trace')

  const proposalId = state.proposalId.trim()
  if (state.tab === 'proposals' && proposalId) url.searchParams.set('proposal', proposalId)
  else url.searchParams.delete('proposal')

  const evalRunId = state.evalRunId.trim()
  if (state.tab === 'evals' && evalRunId) url.searchParams.set('eval', evalRunId)
  else url.searchParams.delete('eval')

  return url.toString()
}

export function buildTraceShareUrl(currentHref: string, traceId: string, scenario?: string): string {
  const clean = new URL(currentHref)
  clean.search = ''
  clean.hash = ''
  return buildHarnessUrl(clean.toString(), {
    scenario: scenario?.trim() || 'all',
    tab: 'traces',
    traceId,
    proposalId: '',
    evalRunId: '',
  })
}
