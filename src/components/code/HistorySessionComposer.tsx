import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { appPath } from '@/lib/base-path'
import { historyControls, applyComposerSelection, selectForDraft, type ComposerDefaults } from './history-composer-controls'
import type { AgentSessionHistoryItem, CodexModelOption } from './types'
import { requestComposerModels } from './useComposerProviderCatalog'
import { AcpComposer, type AcpComposerProps } from './acp/AcpComposer'
import type { Agent } from '@/types/agent'
import { agentForComposerInput, submitAcpDraft } from './acp/acp-composer-behavior'
import { acpComposerStateKeyForAgent, acpComposerStateKeyForSession } from './acp/acp-composer-state'
import { providerComposerStateKey, type AgentComposerState } from './composer-state'
import type { CodeCopy } from './copy'
import { HistoryWriterContext, type HistorySessionPreviewTarget } from './HistorySessionPreviewPane'
import { agentSessionId } from './model'
import { useAgentOpeningController } from './useAgentOpeningController'
import type { ResumeAgentSessionController } from './useResumeAgentSessionController'

export function HistorySessionComposer({ target, agents, history, sessions, composer, draftState, update, onOpen, onNewAgent, copy, language }: {
  target: HistorySessionPreviewTarget
  agents: readonly Agent[]
  history: readonly AgentSessionHistoryItem[]
  sessions: ResumeAgentSessionController
  composer: Omit<AcpComposerProps, 'copy'>
  draftState: AgentComposerState
  update: (key: string, change: (state: AgentComposerState) => AgentComposerState) => void
  onOpen: (id: string) => void
  onNewAgent: () => void
  copy: CodeCopy
  language: string
}) {
  const handle = agentSessionId({ ...target, id: target.sessionId })
  const changeWriter = useContext(HistoryWriterContext)
  const [waitUntil, setWaitUntil] = useState(0)
  const pending = useRef<{ draft: AgentComposerState; defaults: ComposerDefaults | null; deadline?: number } | null>(null)
  const [error, setError] = useState('')
  const zh = language.startsWith('zh')
  const [defaults, setDefaults] = useState<ComposerDefaults | null>(null)
  const [models, setModels] = useState<CodexModelOption[]>([])
  const modelRequest = useRef(0)
  const [defaultsError, setDefaultsError] = useState('')
  const [catalogError, setCatalogError] = useState('')
  const [applying, setApplying] = useState(false)
  const applyingRef = useRef<AbortController | null>(null)
  const latestAgents = useRef(agents)
  latestAgents.current = agents
  const homeId = target.providerHomeId || 'default'
  useEffect(() => {
    const abort = new AbortController()
    const params = new URLSearchParams({ provider: target.provider, homeId })
    void fetch(appPath('/api/history-composer?' + params), {
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]),
    }).then(async response => {
      const data = await response.json()
      if (!response.ok || !Array.isArray(data.modes)) throw new Error(data.error || 'Could not read Agent settings')
      if (!abort.signal.aborted) setDefaults(data)
    }).catch(error => { if (!abort.signal.aborted) setDefaultsError(error.message) })
    return () => abort.abort()
  }, [target.provider, homeId])
  const draftControls: NonNullable<AcpComposerProps['draftControls']> = {
    controls: historyControls(handle, target, defaults, draftState.selection, models, history, agents, zh),
    select: changes => {
      setError('')
      update(acpComposerStateKeyForSession(handle), current => ({
        ...current, selection: selectForDraft(current.selection, changes, defaults),
      }))
    },
    loadModels: () => {
      setCatalogError('')
      const request = ++modelRequest.current
      void requestComposerModels(target.provider, homeId).then(catalog => {
        if (request === modelRequest.current) setModels(catalog)
      }).catch(error => {
        if (request === modelRequest.current) setCatalogError(error.message)
      })
    },
  }
  const { state, controller } = useAgentOpeningController({
    resume: identity => sessions.resume(identity, 'chat'),
    reconcile: identity => sessions.reconcile(identity),
    getAgents: () => agents.map(agent => ({ ...agent, workspace: agent.cwd || '' })),
    activate: async id => {
      // A status check can clear uncertainty, but is never a send gesture.
      const request = pending.current
      pending.current = null
      setWaitUntil(0)
      if (!request) return
      const expired = () => {
        if (!request.deadline || Date.now() < request.deadline) return false
        setError(zh ? '等待已超时，消息未发送。' : 'Wait expired. Message not sent.')
        return true
      }
      if (expired()) return
      const submitted = request.draft
      let agent = agentForComposerInput(agents.find(item => item.id === id) ?? null)
      if (!agent || providerComposerStateKey(agent) !== handle) {
        setError(zh ? '无法确认原会话，消息未发送。' : 'Could not verify the original session. Message not sent.')
        return
      }
      if (agent.runtimeBinding.kind !== 'acp') {
        setError(zh ? '该会话已在终端中打开，请在终端中继续。' : 'This session is open in a terminal. Continue there.')
        return
      }
      const selection = submitted.selection || {}
      if (selection.model || selection.effort || selection.mode || request.defaults?.mode) {
        const abort = new AbortController()
        applyingRef.current = abort
        setApplying(true)
        try {
          const result = await applyComposerSelection(id, target.sessionId, selection,
            AbortSignal.any([abort.signal, AbortSignal.timeout(30_000)]), zh, request.defaults ?? undefined)
          if (abort.signal.aborted) return
          if (result?.changedMode) {
            setDefaults(current => current && { ...current, mode: result.changedMode })
            setError(zh ? '原会话的权限与默认值不同。请核对下方权限后重新发送。'
              : 'This session has different permissions. Check the mode below and send again.')
            return
          }
          agent = agentForComposerInput(latestAgents.current.find(item => item.id === id) ?? null)
          if (!agent || providerComposerStateKey(agent) !== handle || agent.runtimeBinding.kind !== 'acp') {
            throw new Error(zh ? '会话已切换，消息未发送。' : 'Session changed. Message not sent.')
          }
        } catch (error) {
          if (!abort.signal.aborted) setError(error instanceof Error ? error.message : String(error))
          return
        } finally {
          applyingRef.current = null
          if (!abort.signal.aborted) setApplying(false)
        }
      }
      if (expired()) return
      let staged = false
      const goalAbort = new AbortController()
      const submission = submitAcpDraft({
        copy, onGoalError: setError, goalSignal: goalAbort.signal,
        agent, composerKey: acpComposerStateKeyForAgent(agent),
        draft: submitted.draft, draftDocument: submitted.draftDocument,
        attachments: submitted.attachments, contextReferences: submitted.contextReferences,
        composerMode: submitted.mode,
        turnActive: agent.chatTurn?.status === 'active',
        updateComposerState: (destination, stage) => update(destination, current => {
          const next = stage(current)
          staged = next !== current
          return staged ? { ...next, selection: undefined } : next
        }),
      })
      if (typeof submission !== 'boolean') {
        applyingRef.current = goalAbort
        setApplying(true)
        const accepted = await submission
        if (goalAbort.signal.aborted) return
        applyingRef.current = null
        setApplying(false)
        if (accepted) onOpen(id)
        return
      }
      if (!staged) {
        setError(zh ? '消息未加入发送队列，请稍后重试。' : 'Message could not be queued. Try again shortly.')
        return
      }
      onOpen(id)
    },
  })
  useEffect(() => { controller.observeAgents() }, [agents, controller])
  useLayoutEffect(() => () => {
    pending.current = null
    applyingRef.current?.abort()
    changeWriter(null)
  }, [changeWriter])
  const failure = state?.phase === 'failed' ? state : null
  const busy = applying || (!!state && !failure)
  const issue = failure?.info?.sessionIssue
  const occupied = issue === 'session_external_writer' || issue === 'session_local_owner'
  const external = issue === 'session_external_writer' && !failure?.uncertain
  const canStartNew = !busy && !error && !failure?.uncertain && (issue === 'session_missing' || issue === 'session_internal')
  useLayoutEffect(() => {
    changeWriter(busy && state?.phase !== 'checking' ? pending.current?.draft.draft ?? draftState.draft : null)
  }, [busy, changeWriter, draftState.draft, state?.phase])
  // Only a definite rejection of this exact session permits another open.
  // Never retry prompt admission, or turn a status check into a send.
  useEffect(() => {
    if (!waitUntil || busy) return
    if (!external || !pending.current) {
      setWaitUntil(0)
      return
    }
    const request = pending.current
    const remaining = waitUntil - Date.now()
    const delay = remaining > 110_000 ? 2000 : 10_000
    const timer = setTimeout(() => {
      if (pending.current !== request) return
      if (Date.now() >= waitUntil) {
        pending.current = null
        setWaitUntil(0)
        setError(zh ? '等待已超时，消息未发送。' : 'Wait expired. Message not sent.')
      } else controller.retry()
    }, Math.max(0, Math.min(delay, remaining)))
    return () => clearTimeout(timer)
  }, [busy, controller, external, waitUntil, zh])
  const cancelWait = () => {
    pending.current = null
    setWaitUntil(0)
    controller.leave()
  }
  const message = error || (failure?.uncertain ? copy.agentOpeningUncertain : issue ? copy.agentOpeningIssues[issue].title : failure?.message) || defaultsError || catalogError
  const submit = (text?: string) => {
    if (busy || waitUntil || applyingRef.current || failure?.uncertain || composer.submitAction !== 'send') return false
    setError('')
    pending.current = { draft: { ...draftState, draft: text ?? draftState.draft }, defaults }
    controller.open({ source: 'history', identity: target, title: target.title || target.sessionId, workspace: target.workspace || '' })
    return true
  }
  const feedback = waitUntil ? <div className="code-acp-feedback warning" role="status">
    <p>{zh ? '正在等待原会话释放，最多两分钟。释放后自动发送。' : 'Waiting up to two minutes to send when the other client releases this session.'}</p>
    <button type="button" className="code-feedback-action" onClick={cancelWait}>{zh ? '取消等待' : 'Cancel wait'}</button>
  </div> : message && <div className={`code-acp-feedback ${occupied ? 'warning' : 'error'}`} role="alert"
      data-testid={occupied ? 'code-history-occupied' : 'code-history-send-error'}>
      {canStartNew ? <div className="code-history-resume-recovery">
        <strong>{message}</strong>
        {failure?.message && <details>
          <summary>{copy.agentOpeningDetails}</summary>
          <p>{failure.message}</p>
        </details>}
        <button type="button" data-testid="code-history-new-task" className="code-feedback-action" onClick={onNewAgent}>{copy.newAgent}</button>
      </div> : <p>{message}{occupied && (zh ? '，释放后可重新发送。' : '. Send again once it is released.')}</p>}
      {external && !error && (draftState.draft.trim() || draftState.attachments.length > 0) && <button type="button" className="code-feedback-action" onClick={() => {
        const deadline = Date.now() + 120_000
        pending.current = { draft: draftState, defaults, deadline }
        setWaitUntil(deadline)
      }}>{zh ? '释放后自动发送' : 'Send when available'}</button>}
      {failure?.uncertain && <button type="button" className="code-feedback-action"
        onClick={() => { pending.current = null; controller.check() }}>{copy.agentOpeningCheck}</button>}
    </div>
  return <div className="code-composer-shell">
    <AcpComposer draftControls={draftControls} feedback={feedback} {...composer} copy={copy} active agentId="" runtimeState="" runtimeError=""
      sessionRevision={0} sessionUpdatedAt="" contextWindow={null}
      permissions={[]} elicitations={[]} activeElicitations={[]}
      pendingFollowUp={null} submissions={[]} awaitingTranscript={[]}
      submitAction={busy || waitUntil || failure?.uncertain ? 'disabled' : composer.submitAction}
      preparing={busy || Boolean(waitUntil)} onSubmit={submit} />
  </div>
}
