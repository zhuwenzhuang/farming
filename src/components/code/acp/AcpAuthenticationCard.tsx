import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { appPath } from '@/lib/base-path'
import type { CodeCopy } from '../copy'
import type { AcpAuthMethod, AcpAuthTerminal } from './types'

type SignInCopy = CodeCopy['signIn']

function signInOption(method: AcpAuthMethod, copy: SignInCopy) {
  const hint = method.signInHint
  switch (hint?.kind) {
    case 'device-code': return { method, action: copy.deviceAction, order: 0 }
    case 'host-browser': return { method, action: copy.browserAction, order: 1 }
    case 'host-key': return hint.configured
      ? { method, action: copy.useKey, order: 2 }
      : { method, action: null, order: 3, variables: hint.alternatives.join(' / ') }
    default: return { method, description: method.description, action: copy.authenticate, order: 1 }
  }
}

function terminalKeyInput(event: KeyboardEvent<HTMLInputElement>) {
  if (event.ctrlKey && event.key.toLowerCase() === 'c') return '\u0003'
  if (event.key === 'Tab') return '\t'
  if (event.key === 'Escape') return '\u001b'
  if (event.key === 'ArrowUp') return '\u001b[A'
  if (event.key === 'ArrowDown') return '\u001b[B'
  return ''
}

function AcpAuthenticationTerminal({ agentId, authTerminal, copy }: { agentId: string; authTerminal: AcpAuthTerminal; copy: SignInCopy }) {
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const outputRef = useRef<HTMLPreElement | null>(null)
  const terminal = authTerminal.terminal
  const running = authTerminal.state === 'running' && !terminal?.exitStatus
  const interactive = running && terminal?.interactive === true

  useEffect(() => {
    const output = outputRef.current
    if (output) output.scrollTop = output.scrollHeight
  }, [terminal?.output])

  const send = async (value: string) => {
    if (!interactive || !value || sending) return
    setSending(true)
    try {
      const response = await fetch(appPath(`/api/agents/${encodeURIComponent(agentId)}/acp-terminals/${encodeURIComponent(authTerminal.terminalId)}/input`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: value }),
      })
      const body = await response.json().catch(() => null) as { error?: string } | null
      if (!response.ok) throw new Error(body?.error || `${copy.sendFailed} (${response.status})`)
      setError('')
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : copy.sendFailed)
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="code-acp-auth-terminal" data-testid="code-acp-auth-terminal">
      <div className="code-acp-auth-terminal-heading">
        <strong>{authTerminal.name || copy.terminal}</strong>
        <span>{authTerminal.state === 'running' ? copy.waiting : authTerminal.state}</span>
      </div>
      <pre ref={outputRef} data-testid="code-acp-auth-terminal-output">{terminal?.output || copy.starting}</pre>
      {interactive ? (
        <form
          onSubmit={event => {
            event.preventDefault()
            const value = input
            if (!value) return
            setInput('')
            void send(`${value}\r`)
          }}
        >
          <input
            aria-label={copy.input}
            autoComplete="off"
            data-testid="code-acp-auth-terminal-input"
            disabled={sending}
            value={input}
            onChange={event => setInput(event.currentTarget.value)}
            onKeyDown={event => {
              const value = terminalKeyInput(event)
              if (!value) return
              event.preventDefault()
              void send(value)
            }}
          />
          <button type="submit" disabled={sending || !input}>{copy.send}</button>
        </form>
      ) : null}
      {authTerminal.error || error ? <small className="code-acp-auth-terminal-error">{authTerminal.error || error}</small> : null}
    </div>
  )
}

export function AcpAuthenticationCard({
  copy,
  agentId,
  methods,
  authTerminal,
  agentName,
  authenticatingId,
  onAuthenticate,
}: {
  copy: SignInCopy
  agentId: string
  methods: AcpAuthMethod[]
  authTerminal: AcpAuthTerminal | null
  agentName: string
  authenticatingId: string
  onAuthenticate: (methodId: string) => void
}) {
  if (methods.length === 0 && !authTerminal) return null
  const supportedMethods = methods.filter(method => !method.type || method.type === 'agent' || method.type === 'terminal')
    .map(method => signInOption(method, copy)).sort((a, b) => a.order - b.order)
  const clientManagedMethods = methods.filter(method => method.type === 'env_var')
  return (
    <section className="code-acp-request code-acp-authentication" data-testid="code-acp-authentication" role="alert">
      <header><strong>{copy.title(agentName || 'Agent')}</strong></header>
      <div className="code-acp-authentication-methods">
        {authTerminal ? <AcpAuthenticationTerminal agentId={agentId} authTerminal={authTerminal} copy={copy} /> : null}
        {supportedMethods.map(({ method, action, description, variables }) => (
          <div className="code-acp-authentication-method" key={method.id}>
            <div>
              <strong>{method.name || method.id}</strong>
              {description ? <small>{description}</small> : null}
              {method.link ? <a href={method.link} target="_blank" rel="noreferrer">{copy.credentials}</a> : null}
            </div>
            {action ? <button
              type="button"
              disabled={Boolean(authenticatingId)}
              onClick={() => onAuthenticate(method.id)}
            >
              {authenticatingId === method.id || (authTerminal?.methodId === method.id && authTerminal.state === 'running') ? copy.pending : action}
            </button> : <small title={variables}>{copy.keyMissing}</small>}
          </div>
        ))}
        {clientManagedMethods.map(method => (
          <div className="code-acp-authentication-method unsupported" key={method.id}>
            <div>
              <strong>{method.name || method.id}</strong>
              {method.description ? <small>{method.description}</small> : null}
              {method.type === 'env_var' ? (
                <small>
                  {copy.configure(method.vars?.map(variable => variable.label || variable.name).join(', '))}
                </small>
              ) : null}
              {method.link ? <a href={method.link} target="_blank" rel="noreferrer">{copy.credentials}</a> : null}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
