import { useCallback, useEffect, useMemo, useState } from 'react'
import { renderMarkdown } from '../lib/markdown'
import './UserLogsPage.css'
import './AdminConversationsPage.css'

// ── Types ─────────────────────────────────────────────────────────────────

interface Owner {
  id:       string
  name:     string
  email:    string
  nickname: string | null
  picture:  string | null
}

interface ConversationEntry {
  id:           string
  title:        string
  preview:      string
  messageCount: number
  createdAt:    number
  updatedAt:    number
  active:       boolean
  owner:        Owner
}

interface TranscriptMessage {
  role:         'user' | 'assistant'
  content:      string
  at:           number | null
  duration?:    number
  attachments?: { name: string; size: number }[]
  upload?:      { name: string; rowCount: number }
  results?:     { rowCount: number; columns: string[] }
}

interface Transcript extends Omit<ConversationEntry, 'messageCount'> {
  messages: TranscriptMessage[]
}

interface AdminConversationsPageProps {
  onBack: () => void
}

// ── Helpers ───────────────────────────────────────────────────────────────

const REFRESH_MS = 30_000

function formatRelative(ms: number): string {
  const s = Math.floor((Date.now() - ms) / 1000)
  if (s < 60)  return 'Just now'
  const m = Math.floor(s / 60)
  if (m < 60)  return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24)  return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}

function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  })
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

function displayName(o: Owner) {
  return o.nickname ?? o.name
}

// ── AdminConversationsPage ────────────────────────────────────────────────

export default function AdminConversationsPage({ onBack }: AdminConversationsPageProps) {
  const [convs,      setConvs]      = useState<ConversationEntry[]>([])
  const [loading,    setLoading]    = useState(true)
  const [error,      setError]      = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [lastFetch,  setLastFetch]  = useState<Date | null>(null)
  const [userFilter, setUserFilter] = useState('')
  const [query,      setQuery]      = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [transcript, setTranscript] = useState<Transcript | null>(null)
  const [txLoading,  setTxLoading]  = useState(false)
  const [txError,    setTxError]    = useState<string | null>(null)

  const fetchList = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    else        setRefreshing(true)
    setError(null)
    try {
      const r = await fetch('/api/admin/conversations', { credentials: 'include' })
      if (r.status === 403) { setError('Access denied.'); return }
      if (!r.ok)            { throw new Error(`HTTP ${r.status}`) }
      const data = (await r.json()) as { conversations: ConversationEntry[] }
      setConvs(data.conversations)
      setLastFetch(new Date())
    } catch {
      setError('Failed to load conversations. Please try again.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  const fetchTranscript = useCallback(async (id: string, quiet = false) => {
    if (!quiet) { setTxLoading(true); setTranscript(null) }
    setTxError(null)
    try {
      const r = await fetch(`/api/admin/conversations/${id}`, { credentials: 'include' })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      setTranscript((await r.json()) as Transcript)
    } catch {
      setTxError('Failed to load this conversation.')
    } finally {
      setTxLoading(false)
    }
  }, [])

  useEffect(() => { void fetchList() }, [fetchList])

  useEffect(() => {
    if (selectedId) void fetchTranscript(selectedId)
  }, [selectedId, fetchTranscript])

  useEffect(() => {
    const id = setInterval(() => {
      void fetchList(true)
      if (selectedId) void fetchTranscript(selectedId, true)
    }, REFRESH_MS)
    return () => clearInterval(id)
  }, [fetchList, fetchTranscript, selectedId])

  const refresh = () => {
    void fetchList(true)
    if (selectedId) void fetchTranscript(selectedId, true)
  }

  const users = useMemo(() => {
    const byId = new Map<string, Owner & { count: number }>()
    for (const c of convs) {
      const u = byId.get(c.owner.id)
      if (u) u.count++
      else   byId.set(c.owner.id, { ...c.owner, count: 1 })
    }
    return [...byId.values()].sort((a, b) => displayName(a).localeCompare(displayName(b)))
  }, [convs])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return convs.filter((c) =>
      (!userFilter || c.owner.id === userFilter) &&
      (!q || [c.title, c.preview, c.owner.name, c.owner.nickname ?? '', c.owner.email]
        .some((f) => f.toLowerCase().includes(q))),
    )
  }, [convs, userFilter, query])

  return (
    <div className="ul-shell ac-shell">

      {/* ── Page header ────────────────────────────────────────── */}
      <header className="ul-header">
        <button className="ul-back" onClick={onBack} aria-label="Back to chat">
          <BackIcon />
          <span>Back</span>
        </button>
        <h1 className="ul-title">Conversation Logs</h1>
        <div className="ul-header-actions">
          <button
            className={`ul-refresh-btn${refreshing ? ' ul-refresh-btn--spinning' : ''}`}
            onClick={refresh}
            disabled={refreshing}
            title="Refresh"
            aria-label="Refresh conversations"
          >
            <RefreshIcon />
          </button>
          {lastFetch && (
            <span className="ul-last-updated">
              Updated {formatRelative(lastFetch.getTime())}
            </span>
          )}
        </div>
      </header>

      {loading ? (
        <div className="ul-loader"><span className="spinner" /></div>
      ) : error ? (
        <div className="ul-body"><p className="ul-error">{error}</p></div>
      ) : (
        <div className="ac-panes">

          {/* ── Conversation list ──────────────────────────────── */}
          <aside className="ac-list-pane">
            <div className="ac-filters">
              <select
                className="ac-input"
                value={userFilter}
                onChange={(e) => setUserFilter(e.target.value)}
                aria-label="Filter by user"
              >
                <option value="">All users ({convs.length})</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {displayName(u)} — {u.email} ({u.count})
                  </option>
                ))}
              </select>
              <input
                className="ac-input"
                type="search"
                placeholder="Search title, message, user…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            {filtered.length === 0 ? (
              <p className="ul-empty">No conversations found.</p>
            ) : (
              <ul className="ac-list">
                {filtered.map((c) => (
                  <li key={c.id}>
                    <button
                      className={`ac-item${c.id === selectedId ? ' ac-item--active' : ''}`}
                      onClick={() => setSelectedId(c.id)}
                    >
                      <span className="ac-item-top">
                        <OwnerAvatar owner={c.owner} />
                        <span className="ac-item-owner">{displayName(c.owner)}</span>
                        <span className="ac-item-time">{formatRelative(c.updatedAt)}</span>
                      </span>
                      <span className="ac-item-title">{c.title || c.preview || '(untitled)'}</span>
                      <span className="ac-item-meta">
                        {c.messageCount} message{c.messageCount !== 1 ? 's' : ''}
                        {c.active && <span className="ac-live">● Working</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>

          {/* ── Transcript ─────────────────────────────────────── */}
          <section className="ac-transcript-pane">
            {!selectedId ? (
              <p className="ac-placeholder">Select a conversation to read it.</p>
            ) : txLoading ? (
              <div className="ul-loader"><span className="spinner" /></div>
            ) : txError ? (
              <p className="ul-error">{txError}</p>
            ) : transcript && (
              <>
                <div className="ac-tx-header">
                  <OwnerAvatar owner={transcript.owner} large />
                  <div className="ac-tx-heading">
                    <h2 className="ac-tx-title">{transcript.title || transcript.preview || '(untitled)'}</h2>
                    <span className="ac-tx-sub">
                      {displayName(transcript.owner)} · {transcript.owner.email} · started {formatDateTime(transcript.createdAt)}
                    </span>
                  </div>
                </div>

                <div className="ac-tx-messages">
                  {transcript.messages.map((m, i) => <TranscriptBubble key={i} msg={m} />)}
                  {transcript.active && (
                    <p className="ac-placeholder">Booth Radar is still working on a reply…</p>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  )
}

// ── Sub-components ────────────────────────────────────────────────────────

function OwnerAvatar({ owner, large }: { owner: Owner; large?: boolean }) {
  const cls = `ac-avatar${large ? ' ac-avatar--large' : ''}`
  return owner.picture ? (
    <img className={cls} src={owner.picture} alt={displayName(owner)} referrerPolicy="no-referrer" />
  ) : (
    <span className={`${cls} ac-avatar--fallback`}>{displayName(owner).charAt(0).toUpperCase()}</span>
  )
}

function TranscriptBubble({ msg }: { msg: TranscriptMessage }) {
  const html = { __html: renderMarkdown(msg.content.trim()) }

  if (msg.role === 'user') {
    return (
      <div className="msg-row msg-row--user">
        <div className="msg-user-stack">
          {msg.upload && (
            <div className="ac-chip">
              {msg.upload.name} · {msg.upload.rowCount.toLocaleString()} row{msg.upload.rowCount !== 1 ? 's' : ''}
            </div>
          )}
          <div className="msg-bubble msg-bubble--user">
            <span className="msg-content" dangerouslySetInnerHTML={html} />
          </div>
          {msg.at != null && <span className="ac-msg-time">{formatDateTime(msg.at)}</span>}
        </div>
      </div>
    )
  }

  return (
    <div className="msg-row msg-row--assistant">
      <div className="msg-bubble-wrapper">
        <div className="msg-bubble msg-bubble--assistant">
          <span className="msg-content" dangerouslySetInnerHTML={html} />
        </div>
        {(msg.results || (msg.attachments && msg.attachments.length > 0)) && (
          <div className="ac-chips">
            {msg.results && (
              <span className="ac-chip">
                Results table · {msg.results.rowCount.toLocaleString()} row{msg.results.rowCount !== 1 ? 's' : ''}
              </span>
            )}
            {msg.attachments?.map((a, i) => (
              <span key={i} className="ac-chip">{a.name} · {formatBytes(a.size)}</span>
            ))}
          </div>
        )}
        <span className="ac-msg-time">
          {msg.at != null && formatDateTime(msg.at)}
          {msg.duration != null && ` · responded in ${formatDuration(msg.duration)}`}
        </span>
      </div>
    </div>
  )
}

// ── Icons ─────────────────────────────────────────────────────────────────

function BackIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="15 18 9 12 15 6" />
    </svg>
  )
}

function RefreshIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="23 4 23 10 17 10" />
      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
    </svg>
  )
}
