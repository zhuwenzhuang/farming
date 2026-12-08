export function SessionTags({ tags, limit = tags.length }: { tags: string[]; limit?: number }) {
  if (!tags.length) return null
  return (
    <span className="code-history-session-tags" data-testid="code-session-tags">
      {tags.slice(0, limit).map(tag => <span className="code-metadata-pill" key={tag}>{tag}</span>)}
      {tags.length > limit ? <span className="code-metadata-pill" title={tags.slice(limit).join(', ')}>+{tags.length - limit}</span> : null}
    </span>
  )
}
