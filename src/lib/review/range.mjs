const PREFIXED_PATCHSET_RE = /^(?:ps|patchset|patch)[-_#\s]?([1-9][0-9]*)$/i
const BARE_PATCHSET_RE = /^[1-9][0-9]{0,3}$/
const BASE_ALIAS_RE = /^(?:base|merge[-_]?base|0|(?:ps|patchset|patch)[-_#\s]?0)$/i
const LATEST_ALIAS_RE = /^(?:latest|head)$/i
const HEX_SHA_RE = /^[0-9a-f]{7,40}$/i

export function normalizeReviewRangeToken(raw, side = 'base') {
  if (raw === null || raw === undefined) return ''
  const text = String(raw).trim()
  if (!text) return ''
  if (side === 'base' && BASE_ALIAS_RE.test(text)) return 'base'
  if (LATEST_ALIAS_RE.test(text)) return 'latest'
  const prefixed = text.match(PREFIXED_PATCHSET_RE)
  if (prefixed) return `ps${Number(prefixed[1])}`
  if (BARE_PATCHSET_RE.test(text)) return `ps${Number(text)}`
  return text
}

export function readReviewUrlRange(searchInput) {
  const params = searchInput instanceof URLSearchParams
    ? searchInput
    : new URLSearchParams(String(searchInput || ''))
  const rawRange = (params.get('ps') || params.get('range') || '').trim()
  let rangeBase = ''
  let rangeHead = ''
  if (rawRange) {
    if (rawRange.includes('..')) {
      const idx = rawRange.indexOf('..')
      rangeBase = rawRange.slice(0, idx).trim()
      rangeHead = rawRange.slice(idx + 2).trim()
    } else {
      rangeHead = rawRange
    }
  }
  const base = (params.get('base') || params.get('from') || rangeBase || '').trim()
  const head = (params.get('head') || params.get('to') || rangeHead || '').trim()
  const hasAlias = Boolean(
    params.has('from') || params.has('to') || params.has('ps') || params.has('range'),
  )
  return { base, head, hasAlias }
}

export function resolveReviewEndpoint(rawToken, session, side = 'base') {
  const token = String(rawToken ?? '').trim()
  if (!token || !session) return null
  const patchsets = Array.isArray(session.patchsets) ? session.patchsets : []
  const commits = Array.isArray(session.commits) ? session.commits : []
  const mergeBase = String(session.merge_base || (patchsets.length ? patchsets[0].base_revision : '') || '').trim()
  const latestHead = String(session.latest_head || (patchsets.length ? patchsets[patchsets.length - 1].head_revision : '') || '').trim()

  if (side === 'base' && BASE_ALIAS_RE.test(token)) {
    return mergeBase || null
  }
  if (LATEST_ALIAS_RE.test(token)) {
    return latestHead || null
  }

  const prefixed = token.match(PREFIXED_PATCHSET_RE)
  if (prefixed || BARE_PATCHSET_RE.test(token)) {
    const psNum = Number(prefixed ? prefixed[1] : token)
    const hit = patchsets.find(ps => Number(ps?.number) === psNum)
    return hit && hit.head_revision ? String(hit.head_revision).trim() : null
  }

  if (HEX_SHA_RE.test(token)) {
    const low = token.toLowerCase()
    const known = []
    const seen = new Set()
    const pushSha = candidate => {
      const sha = String(candidate || '').trim()
      if (!sha) return
      const key = sha.toLowerCase()
      if (!seen.has(key)) {
        seen.add(key)
        known.push(sha)
      }
    }
    pushSha(mergeBase)
    pushSha(latestHead)
    for (const ps of patchsets) {
      pushSha(ps?.head_revision)
      pushSha(ps?.base_revision)
    }
    for (const c of commits) {
      pushSha(c?.sha)
    }
    const exact = known.find(sha => sha.toLowerCase() === low)
    if (exact) return exact
    const prefixMatches = known.filter(sha => sha.toLowerCase().startsWith(low))
    if (prefixMatches.length === 1) return prefixMatches[0]
    if (prefixMatches.length > 1) return null
    if (token.length === 40) return low
    return null
  }

  return null
}

export function formatReviewEndpointForUrl(revision, session, side = 'base') {
  const rev = String(revision || '').trim()
  if (!rev) return ''
  if (!session) return rev
  const low = rev.toLowerCase()
  const patchsets = Array.isArray(session.patchsets) ? session.patchsets : []
  const mergeBase = String(session.merge_base || (patchsets.length ? patchsets[0].base_revision : '') || '').trim()
  if (side === 'base' && mergeBase && mergeBase.toLowerCase() === low) {
    return 'base'
  }
  for (let i = patchsets.length - 1; i >= 0; i -= 1) {
    const ps = patchsets[i]
    if (ps?.head_revision && String(ps.head_revision).trim().toLowerCase() === low) {
      return `ps${ps.number}`
    }
  }
  return rev
}

export function resolveInitialReviewRange(session, urlSpec = {}, locale = 'zh-CN') {
  const patchsets = Array.isArray(session?.patchsets) ? session.patchsets : []
  const latestHead = String(session?.latest_head || (patchsets.length ? patchsets[patchsets.length - 1].head_revision : '') || '').trim()
  const mergeBase = String(session?.merge_base || (patchsets.length ? patchsets[0].base_revision : '') || '').trim()
  const lastReviewedSha = String(session?.user_review_state?.last_reviewed_sha || '').trim()

  const matchPresetId = (base, head) => {
    const bLow = String(base || '').toLowerCase()
    const hLow = String(head || '').toLowerCase()
    if (mergeBase && latestHead && bLow === mergeBase.toLowerCase() && hLow === latestHead.toLowerCase()) {
      return 'all'
    }
    if (
      lastReviewedSha
      && latestHead
      && lastReviewedSha.toLowerCase() !== latestHead.toLowerCase()
      && bLow === lastReviewedSha.toLowerCase()
      && hLow === latestHead.toLowerCase()
    ) {
      return 'since-last-review'
    }
    if (patchsets.length >= 2) {
      const prevPs = patchsets[patchsets.length - 2]
      const currPs = patchsets[patchsets.length - 1]
      if (
        prevPs?.head_revision
        && currPs?.head_revision
        && prevPs.head_revision.toLowerCase() !== currPs.head_revision.toLowerCase()
        && bLow === prevPs.head_revision.toLowerCase()
        && hLow === currPs.head_revision.toLowerCase()
      ) {
        return 'latest-step'
      }
    }
    return 'custom-range'
  }

  const reqBase = String(urlSpec?.base || '').trim()
  const reqHead = String(urlSpec?.head || '').trim()
  let warning = ''
  if (reqBase || reqHead) {
    const resolvedBase = reqBase ? resolveReviewEndpoint(reqBase, session, 'base') : mergeBase
    const resolvedHead = reqHead ? resolveReviewEndpoint(reqHead, session, 'head') : latestHead
    if (resolvedBase && resolvedHead) {
      return {
        base: resolvedBase,
        head: resolvedHead,
        presetId: matchPresetId(resolvedBase, resolvedHead),
        fromUrl: true,
        warning: '',
      }
    }
    const invalid = []
    if (reqBase && !resolvedBase) invalid.push(`base=${reqBase}`)
    if (reqHead && !resolvedHead) invalid.push(`head=${reqHead}`)
    if (locale === 'en') {
      warning = invalid.length
        ? `Could not find requested range (${invalid.join(', ')}); fell back to default comparison`
        : 'Requested URL range is unavailable; fell back to default comparison'
    } else {
      warning = invalid.length
        ? `未找到指定的版本范围（${invalid.join('、')}），已回退默认对比范围`
        : 'URL 指定的对比范围不可用，已回退默认对比范围'
    }
  }

  if (lastReviewedSha && latestHead && lastReviewedSha.toLowerCase() !== latestHead.toLowerCase()) {
    return {
      base: lastReviewedSha,
      head: latestHead,
      presetId: 'since-last-review',
      fromUrl: false,
      warning,
    }
  }
  return {
    base: mergeBase,
    head: latestHead,
    presetId: 'all',
    fromUrl: false,
    warning,
  }
}

export function countCommentsByPatchsetSha(comments) {
  const counts = new Map()
  if (!Array.isArray(comments)) return counts
  for (const c of comments) {
    if (c?.parentId) continue
    const sha = String(c?.sourcePatchsetSha || '').toLowerCase()
    if (!sha) continue
    const prev = counts.get(sha) || { total: 0, open: 0, ai: 0 }
    prev.total += 1
    if (c.status !== 'resolved') prev.open += 1
    if (c.isAi) prev.ai += 1
    counts.set(sha, prev)
  }
  return counts
}

export function buildPatchsetComparisonPresets(session, options = {}) {
  if (!session || !session.merge_base || !session.latest_head) return []
  const locale = options.locale ?? 'zh-CN'
  const patchsets = Array.isArray(session.patchsets) ? session.patchsets : []
  const latestNum = session.latest_patchset_number || patchsets.length || 1
  const lastReviewedSha = options.lastReviewedSha !== undefined
    ? options.lastReviewedSha
    : session.user_review_state?.last_reviewed_sha
  const lastReviewedPs = options.lastReviewedPs !== undefined
    ? options.lastReviewedPs
    : session.user_review_state?.last_reviewed_ps

  const presets = [
    {
      id: 'all',
      label: locale === 'en' ? 'All' : '全部',
      detail: locale === 'en'
        ? `All changes Base → Patchset ${latestNum} · ${session.merge_base.slice(0, 8)} → ${session.latest_head.slice(0, 8)}`
        : `全部改动 Base → Patchset ${latestNum} · ${session.merge_base.slice(0, 8)} → ${session.latest_head.slice(0, 8)}`,
      base: session.merge_base,
      head: session.latest_head,
    },
  ]
  if (lastReviewedSha && lastReviewedSha !== session.latest_head) {
    const fromLabel = lastReviewedPs ? `Patchset ${lastReviewedPs}` : lastReviewedSha.slice(0, 8)
    presets.push({
      id: 'since-last-review',
      label: locale === 'en' ? 'Since last review' : '自上次评审',
      detail: `${fromLabel} → Patchset ${latestNum} · ${lastReviewedSha.slice(0, 8)} → ${session.latest_head.slice(0, 8)}`,
      base: lastReviewedSha,
      head: session.latest_head,
    })
  }
  if (patchsets.length >= 2) {
    const prevPs = patchsets[patchsets.length - 2]
    const currPs = patchsets[patchsets.length - 1]
    if (prevPs.head_revision && currPs.head_revision && prevPs.head_revision !== currPs.head_revision) {
      presets.push({
        id: 'latest-step',
        label: locale === 'en' ? 'Latest delta' : '最新增量',
        detail: `Patchset ${prevPs.number} → Patchset ${currPs.number} · ${prevPs.head_revision.slice(0, 8)} → ${currPs.head_revision.slice(0, 8)}`,
        base: prevPs.head_revision,
        head: currPs.head_revision,
      })
    }
  }
  return presets
}

export function buildPatchsetEndpointOptions(session, options = {}) {
  if (!session) return undefined
  const locale = options.locale ?? 'zh-CN'
  const formatTs = typeof options.formatTimestamp === 'function' ? options.formatTimestamp : (raw => raw)
  const commentCountBySha = options.commentCountBySha
  const patchsets = Array.isArray(session.patchsets) ? session.patchsets : []
  const crCommits = Array.isArray(session.commits) ? session.commits : []
  const latestNum = session.latest_patchset_number || patchsets.length
  const psHeadShas = new Set(patchsets.map(ps => String(ps.head_revision || '').toLowerCase()).filter(Boolean))
  const extraCommits = crCommits.filter(c => {
    const sha = String(c.sha || '').toLowerCase()
    return sha && (crCommits.length > 1 || !psHeadShas.has(sha))
  })
  const hasCommitGroup = extraCommits.length > 0
  const psGroup = hasCommitGroup ? 'Patchsets' : undefined

  const formatPsMeta = sha => {
    const stats = commentCountBySha?.get(String(sha || '').toLowerCase())
    if (!stats || stats.total === 0) return undefined
    if (stats.open > 0) return locale === 'en' ? `${stats.open} open` : `${stats.open} 未解决`
    return locale === 'en' ? `${stats.total} comments` : `${stats.total} 评论`
  }

  const subjectByNumber = new Map(patchsets.map(ps => [ps.number, ps.commit_subject || '']))
  const psChoices = [...patchsets].reverse().map(ps => ({
    id: `ps-${ps.number}`,
    revision: ps.head_revision,
    baseRevision: ps.base_revision || session.merge_base || undefined,
    shortLabel: `Patchset ${ps.number}`,
    label: `Patchset ${ps.number} · ${ps.head_revision.slice(0, 8)}${ps.push_time ? ` · ${formatTs(ps.push_time)}` : ''}`,
    badge: ps.number === latestNum ? (locale === 'en' ? 'Latest' : '最新') : (ps.rebased ? 'Rebase' : undefined),
    badgeTone: ps.number === latestNum ? 'latest' : (ps.rebased ? 'rebase' : undefined),
    meta: formatPsMeta(ps.head_revision),
    stats: ps.stats && Number.isFinite(ps.stats.added) ? { added: ps.stats.added, removed: ps.stats.removed || 0 } : undefined,
    detail: ps.commit_subject && ps.commit_subject !== subjectByNumber.get(ps.number - 1) ? ps.commit_subject : undefined,
    group: psGroup,
  }))

  const commitChoices = extraCommits.map((c, idx) => {
    const num = extraCommits.length - idx
    const parentSha = Array.isArray(c.parent_ids) && c.parent_ids.length ? c.parent_ids[0] : (session.merge_base || undefined)
    return {
      id: `commit-${c.sha}`,
      revision: c.sha,
      baseRevision: parentSha,
      shortLabel: `Commit ${num} · ${c.short_sha || c.sha.slice(0, 8)}`,
      label: `${c.short_sha || c.sha.slice(0, 8)} · ${c.title || 'Commit'}`,
      meta: c.author || undefined,
      detail: c.authored_at ? formatTs(c.authored_at) : undefined,
      group: 'Commits',
    }
  })

  const baseChoices = [...psChoices]
  const seenBaseShas = new Set()
  const historicalBases = []
  for (const ps of [...patchsets].reverse()) {
    const b = String(ps.base_revision || '').toLowerCase()
    if (b && b !== String(session.merge_base || '').toLowerCase() && !seenBaseShas.has(b)) {
      seenBaseShas.add(b)
      historicalBases.push({
        id: `base-ps-${ps.number}`,
        revision: b,
        shortLabel: `Base (Patchset ${ps.number})`,
        label: locale === 'en'
          ? `Base (before Patchset ${ps.number}) · ${b.slice(0, 8)}`
          : `Base (Patchset ${ps.number} 前基线) · ${b.slice(0, 8)}`,
        group: psGroup,
      })
    }
  }
  if (session.merge_base) {
    seenBaseShas.add(session.merge_base.toLowerCase())
    baseChoices.push({
      id: 'merge-base',
      isBase: true,
      revision: session.merge_base,
      shortLabel: 'Base',
      label: `Base (${session.target_branch || 'master'}) · ${session.merge_base.slice(0, 8)}`,
      group: psGroup,
    })
  }
  baseChoices.push(...historicalBases)
  if (commitChoices.length) {
    for (const c of commitChoices) {
      if (!seenBaseShas.has(c.revision.toLowerCase()) && !psHeadShas.has(c.revision.toLowerCase())) {
        baseChoices.push(c)
      } else if (crCommits.length > 1) {
        baseChoices.push({ ...c, id: `base-${c.id}` })
      }
    }
  }

  const headChoices = psChoices.length ? [...psChoices] : (session.latest_head ? [{
    id: 'latest',
    revision: session.latest_head,
    baseRevision: session.merge_base || undefined,
    shortLabel: 'Latest',
    label: `Latest · ${session.latest_head.slice(0, 8)}`,
  }] : [])
  if (commitChoices.length) {
    headChoices.push(...commitChoices)
  }

  return {
    base: baseChoices,
    head: headChoices,
  }
}
