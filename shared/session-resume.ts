// A rejected resume identifies a failure at that instant, never a durable lock.
export const SESSION_ISSUES = [
  'session_external_writer', 'session_local_owner', 'session_missing', 'session_internal',
] as const

export type SessionIssue = (typeof SESSION_ISSUES)[number]

export function isSessionIssue(value: unknown): value is SessionIssue {
  return SESSION_ISSUES.some(issue => issue === value)
}
