import { Fragment, useCallback, useEffect, useRef, useState } from 'react'

// ── Theme ─────────────────────────────────────────────────────────────────────

type Theme = 'dark' | 'light'

function useTheme(): { theme: Theme; toggleTheme: () => void } {
  const [theme, setTheme] = useState<Theme>(
    () => (localStorage.getItem('br:theme') as Theme) ?? 'dark',
  )
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    localStorage.setItem('br:theme', theme)
  }, [theme])
  return { theme, toggleTheme: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')) }
}
import { useStream, type Attachment, type ResultRow } from '../hooks/useStream'
import { logout, type AuthUser } from '../hooks/useAuth'
import AccountPage from './AccountPage'
import UserLogsPage from './UserLogsPage'
import AdminConversationsPage from './AdminConversationsPage'
import ExportButton from './ExportButton'
import JobChip from './JobChip'
import ImageLightbox from './ImageLightbox'
import { readStyleList, STYLE_LIST_ACCEPT, type StyleList } from '../lib/styleList'
import { renderMarkdown } from '../lib/markdown'
import './ChatBox.css'

// Larger results aren't rendered in the chat; they download as a CSV file
const MAX_INLINE_ROWS = 20
// Default style columns only product tables have; their long text never fits the chat
const PRODUCT_COLUMNS = new Set(['product title', 'style number', 'style name', 'description', 'bullets', 'specs'])

function isProductTable(columns: string[]): boolean {
  return columns.some((c) => PRODUCT_COLUMNS.has(c.trim().toLowerCase()))
}

// ── Types ──────────────────────────────────────────────────────────────────

type Role = 'user' | 'assistant' | 'status' | 'system' | 'thinking'

/** A style list sent with a user message (the rows stay on the server). */
interface UploadInfo {
  name: string
  rowCount: number
}

/**
 * The results table a reply produced. The latest reply's card shows the live table;
 * earlier ones show these values, with rows only for small tables.
 */
interface ResultsInfo {
  turnId: string
  rowCount: number
  columns: string[]
  rows?: ResultRow[]
}

interface Message {
  id: string
  role: Role
  text: string
  streaming?: boolean
  attachments?: Attachment[]
  upload?: UploadInfo
  duration?: number   // ms elapsed from send → turn complete
  results?: ResultsInfo
}

interface ConversationSummary {
  id: string
  title: string
  preview: string
  createdAt: number
  pinned?: boolean
}

interface ConversationResponse {
  id: string
  messages: {
    role: 'user' | 'assistant' | 'thinking'
    content: string
    attachments?: Attachment[]
    upload?: UploadInfo
    duration?: number
    results?: ResultsInfo
  }[]
  results: ResultRow[]
  activeTurnId: string | null
}

// ── Storage keys (scoped per user to isolate data across accounts) ──────────

function convListKey(userId: string)   { return `booth-radar:conversations:${userId}` }
function activeConvKey(userId: string) { return `booth-radar:conversationId:${userId}` }

// ── Welcome sentinel (used as array marker — never rendered as a bubble) ─────

const WELCOME: Message = { id: 'welcome', role: 'assistant', text: '' }

// ── Greeting helpers ──────────────────────────────────────────────────────────

/** Immediate client-side fallback — used only if the API call fails */
function getStaticGreeting(name?: string): { greeting: string; subtext: string } {
  const hour   = new Date().getHours()
  const suffix = name ? `, ${name}` : ''
  const sub    = "Point me at any public website and tell me what to collect — exhibitors, products, prices, dealers — as a CSV."
  if (hour >= 5  && hour < 12) return { greeting: `Good morning${suffix}! I'm Booth Radar.`, subtext: sub }
  if (hour >= 12 && hour < 17) return { greeting: `Good afternoon${suffix}! I'm Booth Radar.`, subtext: sub }
  if (hour >= 17 && hour < 21) return { greeting: `Good evening${suffix}! I'm Booth Radar.`, subtext: sub }
  return { greeting: `Good night${suffix}! I'm Booth Radar.`, subtext: sub }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function genId() {
  return Math.random().toString(36).slice(2)
}

function truncate(s: string, n: number) {
  return s.length > n ? s.slice(0, n) + '…' : s
}

function getConversations(userId: string): ConversationSummary[] {
  try {
    return JSON.parse(localStorage.getItem(convListKey(userId)) ?? '[]')
  } catch {
    return []
  }
}

function saveConversations(userId: string, list: ConversationSummary[]) {
  localStorage.setItem(convListKey(userId), JSON.stringify(list))
}

function groupByDate(convs: ConversationSummary[]) {
  const todayStart     = new Date().setHours(0, 0, 0, 0)
  const yesterdayStart = todayStart - 86_400_000
  const weekStart      = todayStart - 7  * 86_400_000
  const monthStart     = todayStart - 30 * 86_400_000

  const groups: { label: string; items: ConversationSummary[] }[] = []

  const push = (label: string, items: ConversationSummary[]) => {
    if (items.length) groups.push({ label, items })
  }

  push('Today',            convs.filter((c) => c.createdAt >= todayStart))
  push('Yesterday',        convs.filter((c) => c.createdAt >= yesterdayStart && c.createdAt < todayStart))
  push('Previous 7 Days',  convs.filter((c) => c.createdAt >= weekStart      && c.createdAt < yesterdayStart))
  push('Previous 30 Days', convs.filter((c) => c.createdAt >= monthStart     && c.createdAt < weekStart))
  push('Older',            convs.filter((c) => c.createdAt < monthStart))

  return groups
}

// ── ChatBox ─────────────────────────────────────────────────────────────────

export default function ChatBox({ user }: { user: AuthUser }) {
  const { theme, toggleTheme } = useTheme()

  // Sidebar
  const [conversations, setConversations] = useState<ConversationSummary[]>(() => getConversations(user.id))
  const [sidebarOpen, setSidebarOpen]     = useState(true)

  // Profile dropdown + account / admin pages
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const [view, setView] = useState<'chat' | 'account' | 'userlogs' | 'conversations'>('chat')
  const [nickname, setNickname] = useState<string | null>(null)
  const profileMenuRef = useRef<HTMLDivElement>(null)

  // Active conversation
  const [messages,        setMessages]        = useState<Message[]>([WELCOME])
  const [input,           setInput]           = useState('')
  const [upload,          setUpload]          = useState<StyleList | null>(null)
  const [uploadError,     setUploadError]     = useState<string | null>(null)
  const [dragOver,        setDragOver]        = useState(false)
  const [conversationId,  setConversationId]  = useState<string | null>(null)
  const [turnId,   setTurnId]   = useState<string | null>(null)
  const [results,  setResults]  = useState<ResultRow[]>([])
  // The running turn changed the table: its card is live and the previous one is frozen
  const [turnHasResults, setTurnHasResultsState] = useState(false)
  // Read by stream callbacks, which can run twice before a re-render
  const turnHasResultsRef = useRef(false)
  const setTurnHasResults = useCallback((value: boolean) => {
    turnHasResultsRef.current = value
    setTurnHasResultsState(value)
  }, [])
  const [busy,       setBusy]       = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [loadingConv, setLoadingConv] = useState(false)
  // Bumped after each turn so the job chip looks for a job the turn started
  const [jobCheck, setJobCheck] = useState(0)
  // Job finish messages that arrived mid-turn; shown when the turn ends
  const pendingJobMessages = useRef<string[]>([])

  const bottomRef      = useRef<HTMLDivElement>(null)
  const streamingMsgId = useRef<string | null>(null)
  const thinkingMsgId  = useRef<string | null>(null)
  // Whether the activity bubble's last line is a progress line the next one replaces
  const lastLineProgress = useRef(false)
  const inputRef       = useRef<HTMLTextAreaElement>(null)
  const fileInputRef   = useRef<HTMLInputElement>(null)
  const turnStartRef   = useRef<number | null>(null)

  // ── Auto-resize textarea ───────────────────────────────────────────────
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'           // shrink first to get accurate scrollHeight
    el.style.height = `${el.scrollHeight}px`
  }, [input])

  // Return focus to the input when a turn ends, unless the user moved to another field
  useEffect(() => {
    if (busy) return
    const active = document.activeElement
    if (!active || active === document.body || active.closest('.input-form')) {
      inputRef.current?.focus()
    }
  }, [busy])

  // Refs for title generation (avoid stale closure issues)
  const conversationIdRef = useRef<string | null>(conversationId)
  const isFirstTurnRef    = useRef(false)

  useEffect(() => {
    conversationIdRef.current = conversationId
  }, [conversationId])

  const addMessage = useCallback((msg: Message) => {
    setMessages((prev) => [...prev, msg])
  }, [])

  // ── Worker health check ────────────────────────────────────────────────

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d: { workerConnected: boolean }) => {
        if (!d.workerConnected) {
          addMessage({
            id:   genId(),
            role: 'system',
            text: '⚠️ The Booth Radar worker is currently offline. Messages will fail until it reconnects.',
          })
        }
      })
      .catch(() => {})
  }, [addMessage])

  // ── Fetch nickname from profile ────────────────────────────────────────

  useEffect(() => {
    fetch('/api/me', { credentials: 'include' })
      .then((r) => r.json() as Promise<{ nickname: string | null }>)
      .then((d) => { if (d.nickname) setNickname(d.nickname) })
      .catch(() => {})
  }, [])

  // ── Sync conversation list from server ────────────────────────────────

  useEffect(() => {
    fetch('/api/conversations', { credentials: 'include' })
      .then((r) => r.json() as Promise<{ conversations: Array<{ id: string; title: string; preview: string; createdAt: number }> }>)
      .then(({ conversations: serverList }) => {
        if (!serverList.length) return
        // Merge: server is authoritative for existence/title/preview/createdAt;
        // localStorage preserves the pinned flag
        setConversations((prev) => {
          const pinnedById = new Map(prev.map((c) => [c.id, c.pinned ?? false]))
          const merged = serverList.map((s) => ({
            id:        s.id,
            title:     s.title || s.preview.split(' ').slice(0, 5).join(' ') || 'Untitled',
            preview:   s.preview,
            createdAt: s.createdAt,
            pinned:    pinnedById.get(s.id) ?? false,
          }))
          saveConversations(user.id, merged)
          return merged
        })
      })
      .catch(() => {})
  }, [user.id])

  // ── Close profile menu when clicking outside ───────────────────────────

  useEffect(() => {
    if (!profileMenuOpen) return
    function handleClick(e: MouseEvent) {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [profileMenuOpen])

  // ── Restore active conversation on mount ───────────────────────────────
  // Intentionally not restoring the last conversation on login — users always
  // land on the New Chat UI. They can resume a previous conversation from the sidebar.

  // ── Auto-scroll ────────────────────────────────────────────────────────

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, results])

  // ── Load a conversation by id ──────────────────────────────────────────

  async function loadConversation(id: string, onMount = false) {
    setLoadingConv(true)
    try {
      const r = await fetch(`/api/conversations/${id}`)
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const c: ConversationResponse = await r.json()
      streamingMsgId.current = null
      thinkingMsgId.current  = null
      setMessages([
        WELCOME,
        ...c.messages.map((m) => ({
          id:          genId(),
          role:        m.role as Role,
          text:        m.content,
          attachments: m.attachments,
          upload:      m.upload,
          duration:    m.duration,
          results:     m.results,
        })),
      ])
      setResults(c.results)
      setTurnHasResults(false)
      setConversationId(id)
      conversationIdRef.current = id
      localStorage.setItem(activeConvKey(user.id), id)
      setView('chat')
      if (c.activeTurnId) {
        setBusy(true)
        setTurnId(c.activeTurnId)
        turnStartRef.current = Date.now()
      }
    } catch {
      if (onMount) {
        localStorage.removeItem(activeConvKey(user.id))
        setConversationId(null)
      }
    } finally {
      setLoadingConv(false)
    }
  }

  // ── Generate AI title for a new conversation ───────────────────────────

  async function generateTitle(convId: string) {
    try {
      const r = await fetch(`/api/conversations/${convId}/generate-title`, { method: 'POST' })
      if (!r.ok) return
      const { title } = (await r.json()) as { title: string }
      if (!title) return
      setConversations((prev) => {
        const updated = prev.map((c) => (c.id === convId ? { ...c, title } : c))
        saveConversations(user.id, updated)
        return updated
      })
    } catch {
      // Non-critical — fallback title stays
    }
  }

  // ── Stream handlers ────────────────────────────────────────────────────

  function finishStreaming(duration?: number) {
    const id = streamingMsgId.current
    streamingMsgId.current = null
    if (id) {
      setMessages((prev) =>
        prev
          .filter((m) => m.id !== id || m.text.trim() !== '' || m.attachments?.length || m.results)
          .map((m) =>
            m.id === id
              ? { ...m, streaming: false, ...(duration != null ? { duration } : {}) }
              : m,
          ),
      )
    }
    closeActivity()
  }

  function closeActivity() {
    const tid = thinkingMsgId.current
    thinkingMsgId.current = null
    if (tid) {
      setMessages((prev) =>
        prev.map((m) => (m.id === tid ? { ...m, streaming: false } : m)),
      )
    }
  }

  /**
   * Add reasoning text or status lines to the open activity bubble, opening one if
   * needed. While streaming it previews only the latest line; expanded, it shows all.
   */
  function appendActivity(next: (prevText: string) => string) {
    const tid = thinkingMsgId.current
    if (!tid) {
      // Close the reply bubble so text after this activity appears below it, not above
      if (streamingMsgId.current) finishStreaming()
      const newId = genId()
      thinkingMsgId.current = newId
      addMessage({ id: newId, role: 'thinking', text: next(''), streaming: true })
      return
    }
    setMessages((prev) => prev.map((m) => (m.id === tid ? { ...m, text: next(m.text) } : m)))
  }

  function handleThinking(text: string) {
    lastLineProgress.current = false
    appendActivity((prevText) => prevText + text)
  }

  function handleToken(text: string) {
    // The reply has started: the activity before it is finished
    if (text.trim() && thinkingMsgId.current) closeActivity()
    const id = streamingMsgId.current
    if (!id) {
      const newId = genId()
      streamingMsgId.current = newId
      addMessage({ id: newId, role: 'assistant', text, streaming: true })
      return
    }
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, text: m.text + text } : m)))
  }

  /** Attach a file to the turn's latest assistant bubble, creating one if needed. */
  function handleFile(file: Attachment) {
    setMessages((prev) => {
      const lastUser = prev.map((m) => m.role).lastIndexOf('user')
      const idx      = prev.map((m) => m.role).lastIndexOf('assistant')
      if (idx > lastUser && prev[idx].id !== 'welcome') {
        return prev.map((m, i) =>
          i === idx ? { ...m, attachments: [...(m.attachments ?? []), file] } : m,
        )
      }
      return [...prev, { id: genId(), role: 'assistant', text: '', attachments: [file] }]
    })
  }

  /** The turn's first table change freezes the previous card with the table as it was. */
  function handleResults(next: ResultRow[]) {
    if (!turnHasResultsRef.current) {
      setTurnHasResults(true)
      const frozen = results
      setMessages((prev) => {
        const idx = prev.map((m) => Boolean(m.results)).lastIndexOf(true)
        if (idx < 0) return prev
        const info: ResultsInfo = {
          turnId:   prev[idx].results!.turnId,
          rowCount: frozen.length,
          columns:  Object.keys(frozen[0] ?? {}),
          rows:     frozen.length <= MAX_INLINE_ROWS ? frozen : undefined,
        }
        return prev.map((m, i) => (i === idx ? { ...m, results: info } : m))
      })
    }
    setResults(next)
  }

  /** Give the turn's latest assistant bubble the card for the table the turn produced. */
  function attachResults(forTurn: string, rows: ResultRow[]) {
    const info: ResultsInfo = { turnId: forTurn, rowCount: rows.length, columns: Object.keys(rows[0] ?? {}) }
    setMessages((prev) => {
      const lastUser = prev.map((m) => m.role).lastIndexOf('user')
      const idx      = prev.map((m) => m.role).lastIndexOf('assistant')
      if (idx > lastUser && prev[idx].id !== 'welcome') {
        return prev.map((m, i) => (i === idx ? { ...m, results: info } : m))
      }
      return [...prev, { id: genId(), role: 'assistant', text: '', results: info }]
    })
  }

  /** Add a status line; a progress line ("Mapped 12/123") replaces the progress line before it. */
  function handleStatus(text: string, progress: boolean) {
    const replace = progress && lastLineProgress.current && thinkingMsgId.current !== null
    lastLineProgress.current = progress
    appendActivity((prevText) => {
      const base = replace ? prevText.slice(0, prevText.lastIndexOf('\n', prevText.length - 2) + 1) : prevText
      return `${base && !base.endsWith('\n') ? `${base}\n` : base}${text}\n`
    })
  }

  function endTurn() {
    const elapsed = turnStartRef.current != null ? Date.now() - turnStartRef.current : undefined
    turnStartRef.current = null
    finishStreaming(elapsed)
    setBusy(false)
    setTurnId(null)
    setTurnHasResults(false)
    setJobCheck((n) => n + 1)
    for (const text of pendingJobMessages.current.splice(0)) {
      addMessage({ id: genId(), role: 'assistant', text })
    }
    // Generate a proper title for the first turn of a new conversation
    if (isFirstTurnRef.current && conversationIdRef.current) {
      void generateTitle(conversationIdRef.current)
      isFirstTurnRef.current = false
    }
  }

  // Reset cancelling state whenever the turn ends (busy goes false)
  useEffect(() => {
    if (!busy) setCancelling(false)
  }, [busy])

  useStream(turnId, {
    onThinking: handleThinking,
    onToken:    handleToken,
    onStatus:   handleStatus,
    onResults:  handleResults,
    onFile:     handleFile,
    onDone: (res) => {
      if (turnHasResultsRef.current && turnId) attachResults(turnId, res)
      setResults(res)
      endTurn()
    },
    onError: (message) => {
      endTurn()
      addMessage({ id: genId(), role: 'system', text: `❌ ${message}` })
    },
    onCancelled: () => {
      endTurn()
      addMessage({ id: genId(), role: 'status', text: '⏹ Stopped' })
    },
    onExpired: () => {
      endTurn()
      const id = conversationIdRef.current
      if (id) void loadConversation(id)
    },
  })

  // ── Background job ─────────────────────────────────────────────────────

  async function refreshResults() {
    const id = conversationIdRef.current
    if (!id) return
    try {
      const r = await fetch(`/api/conversations/${id}`)
      if (!r.ok) return
      const c: ConversationResponse = await r.json()
      if (conversationIdRef.current === id) setResults(c.results)
    } catch {
      // The next batch refreshes again
    }
  }

  function handleJobFinished(text: string) {
    if (!text) return
    if (busy) pendingJobMessages.current.push(text)
    else addMessage({ id: genId(), role: 'assistant', text })
  }

  // ── Style list upload ──────────────────────────────────────────────────

  async function attachFile(file: File | undefined) {
    if (!file) return
    setUploadError(null)
    try {
      setUpload(await readStyleList(file))
    } catch (err) {
      setUpload(null)
      setUploadError((err as Error).message)
    }
    inputRef.current?.focus()
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault()
    setDragOver(false)
    void attachFile(e.dataTransfer.files[0])
  }

  // ── Send message ───────────────────────────────────────────────────────

  async function send() {
    const typed = input.trim()
    if ((!typed && !upload) || busy) return
    const text = typed || 'Scrape the styles in the attached file.'
    const sentUpload = upload

    addMessage({
      id: genId(),
      role: 'user',
      text,
      upload: sentUpload ? { name: sentUpload.name, rowCount: sentUpload.rows.length } : undefined,
    })
    setInput('')
    setUpload(null)
    setUploadError(null)
    setBusy(true)

    try {
      const res = await fetch('/api/chat', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ conversationId, message: text, upload: sentUpload ?? undefined }),
      })
      const body = (await res.json().catch(() => ({}))) as {
        error?: string
        conversationId?: string
        turnId?: string
      }
      if (!res.ok || !body.conversationId || !body.turnId) {
        throw new Error(body.error ?? `HTTP ${res.status}`)
      }

      setConversationId(body.conversationId)
      conversationIdRef.current = body.conversationId
      localStorage.setItem(activeConvKey(user.id), body.conversationId)
      setTurnId(body.turnId)
      turnStartRef.current = Date.now()

      // Track in sidebar — add if it's a brand-new conversation
      if (!conversations.find((c) => c.id === body.conversationId)) {
        isFirstTurnRef.current = true
        const summary: ConversationSummary = {
          id:        body.conversationId!,
          title:     truncate(text, 42),
          preview:   truncate(text, 80),
          createdAt: Date.now(),
        }
        const updated = [summary, ...conversations]
        setConversations(updated)
        saveConversations(user.id, updated)
      }
    } catch (err) {
      setBusy(false)
      setUpload(sentUpload)
      addMessage({ id: genId(), role: 'system', text: `❌ ${(err as Error).message}` })
    }
  }

  async function stop() {
    if (!turnId || cancelling) return
    setCancelling(true)
    try {
      await fetch(`/api/turns/${turnId}/cancel`, { method: 'POST', credentials: 'include' })
    } catch {
      // Ignore — the SSE cancelled event will handle cleanup regardless
    }
  }

  function newChat() {
    localStorage.removeItem(activeConvKey(user.id))
    streamingMsgId.current = null
    thinkingMsgId.current  = null
    setConversationId(null)
    conversationIdRef.current = null
    setTurnId(null)
    setBusy(false)
    setResults([])
    setTurnHasResults(false)
    setMessages([WELCOME])
    setInput('')
    setUpload(null)
    setUploadError(null)
    setView('chat')
    inputRef.current?.focus()
  }

  function deleteConversation(id: string, e: React.MouseEvent) {
    e.stopPropagation()
    const updated = conversations.filter((c) => c.id !== id)
    setConversations(updated)
    saveConversations(user.id, updated)
    if (conversationId === id) newChat()
  }

  async function renameConversation(id: string, newTitle: string) {
    const trimmed = newTitle.trim()
    if (!trimmed) return
    // Optimistic update
    setConversations((prev) => {
      const updated = prev.map((c) => (c.id === id ? { ...c, title: trimmed } : c))
      saveConversations(user.id, updated)
      return updated
    })
    // Persist to server (non-blocking — optimistic update stays on failure)
    try {
      await fetch(`/api/conversations/${id}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body:    JSON.stringify({ title: trimmed }),
      })
    } catch {
      // Non-critical
    }
  }

  function pinConversation(id: string, e: React.MouseEvent) {
    e.stopPropagation()
    const updated = conversations.map((c) =>
      c.id === id ? { ...c, pinned: !c.pinned } : c,
    )
    setConversations(updated)
    saveConversations(user.id, updated)
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    void send()
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send()
    }
  }

  const isWelcomeState  = messages.length === 1 && messages[0].id === 'welcome'
  const displayMessages = messages.filter((m) => m.id !== 'welcome')

  // The live table belongs to the last reply with a card; conversations saved before
  // cards were per reply show it under their last reply
  const liveCardId = turnHasResults ? null : (
    [...displayMessages].reverse().find((m) => m.results)?.id
      ?? (results.length ? [...displayMessages].reverse().find((m) => m.role === 'assistant')?.id : undefined)
      ?? null
  )

  function renderResultsCard(msg: Message) {
    if (!conversationId) return null
    if (msg.id === liveCardId) {
      if (!results.length) return null
      return (
        <ResultsCard
          conversationId={conversationId}
          turnId={msg.results?.turnId}
          rowCount={results.length}
          columns={Object.keys(results[0])}
          rows={results}
          busy={busy}
        />
      )
    }
    if (!msg.results?.rowCount) return null
    return <ResultsCard conversationId={conversationId} {...msg.results} busy={false} />
  }

  const last      = messages[messages.length - 1]
  const showTyping = busy && !(
    (last?.role === 'assistant' || last?.role === 'thinking') && last.streaming
  )
  const activeTitle = conversationId
    ? (conversations.find((c) => c.id === conversationId)?.title ?? 'Conversation')
    : 'New chat'

  const pinnedConvs  = conversations.filter((c) => c.pinned)
  const unpinnedConvs = conversations.filter((c) => !c.pinned)

  // ── Shared input form renderer ─────────────────────────────────────────

  function renderInputForm() {
    return (
      <form className="input-form" onSubmit={handleSubmit}>
        {upload && (
          <div className="upload-chip">
            <span className="attachment-chip-ext">{fileExtension(upload.name)}</span>
            <span className="attachment-chip-meta">
              <span className="attachment-chip-name">{upload.name}</span>
              <span className="attachment-chip-size">
                {upload.rows.length.toLocaleString()} row{upload.rows.length !== 1 ? 's' : ''}
              </span>
            </span>
            <button
              type="button"
              className="upload-chip-remove"
              onClick={() => setUpload(null)}
              title="Remove file"
              aria-label="Remove file"
            >
              ✕
            </button>
          </div>
        )}
        {uploadError && <p className="upload-error">❌ {uploadError}</p>}
        <div
          className={`input-wrapper${dragOver ? ' input-wrapper--drag' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept={STYLE_LIST_ACCEPT}
            hidden
            onChange={(e) => {
              void attachFile(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <button
            className="attach-btn"
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            title="Attach a style list (CSV, Excel or TXT)"
            aria-label="Attach a style list"
          >
            <PaperclipIcon />
          </button>
          <textarea
            ref={inputRef}
            className="chat-input"
            placeholder="Ask Booth Radar"
            value={input}
            rows={1}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            autoFocus
          />
          {busy ? (
            <button
              className={`send-btn send-btn--stop${cancelling ? ' send-btn--stopping' : ''}`}
              type="button"
              disabled={cancelling}
              onClick={() => void stop()}
              title="Stop generation"
              aria-label="Stop generation"
            >
              <StopIcon />
            </button>
          ) : (
            <button
              className="send-btn"
              type="submit"
              disabled={!input.trim() && !upload}
              title="Send message"
              aria-label="Send message"
            >
              <SendIcon />
            </button>
          )}
        </div>
        <p className="input-hint">
          Booth Radar can make mistakes. Verify important data before use.
        </p>
      </form>
    )
  }

  // ── Render ─────────────────────────────────────────────────────────────

  return (
    <div className="app-shell">

      {/* ── Sidebar ─────────────────────────────────────────────────── */}
      <aside className={`sidebar${sidebarOpen ? '' : ' sidebar--collapsed'}`}>

        <div className="sidebar-top">
          <div className="sidebar-brand">
            <RadarLogoIcon className="sidebar-brand-icon" />
            {sidebarOpen && <span className="sidebar-brand-name">Booth Radar</span>}
          </div>
          <div className="sidebar-top-actions">
            {sidebarOpen && (
              <button
                className="sidebar-theme-btn"
                onClick={toggleTheme}
                title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              >
                {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
              </button>
            )}
            <button
              className="sidebar-collapse-btn"
              onClick={() => setSidebarOpen((o) => !o)}
              title={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
            >
              {sidebarOpen ? <CollapseIcon /> : <ExpandIcon />}
            </button>
          </div>
        </div>

        <button className="new-chat-btn" onClick={newChat} title="New chat">
          <PlusIcon />
          {sidebarOpen && <span>New chat</span>}
        </button>

        {sidebarOpen && (
          <nav className="conv-list" aria-label="Conversation history">
            {conversations.length === 0 ? (
              <p className="conv-empty">No conversations yet</p>
            ) : (
              <>
                {/* ── Pinned section ─────────────────────────────── */}
                {pinnedConvs.length > 0 && (
                  <div className="conv-group">
                    <p className="conv-group-label">
                      <PinIcon className="conv-group-pin-icon" /> Pinned
                    </p>
                    {pinnedConvs.map((conv) => (
                      <ConvItem
                        key={conv.id}
                        conv={conv}
                        active={conv.id === conversationId}
                        onSelect={() => void loadConversation(conv.id)}
                        onPin={(e) => pinConversation(conv.id, e)}
                        onDelete={(e) => deleteConversation(conv.id, e)}
                        onRename={(title) => void renameConversation(conv.id, title)}
                      />
                    ))}
                  </div>
                )}

                {/* ── Date-grouped unpinned ──────────────────────── */}
                {groupByDate(unpinnedConvs).map((group) => (
                  <div key={group.label} className="conv-group">
                    <p className="conv-group-label">{group.label}</p>
                    {group.items.map((conv) => (
                      <ConvItem
                        key={conv.id}
                        conv={conv}
                        active={conv.id === conversationId}
                        onSelect={() => void loadConversation(conv.id)}
                        onPin={(e) => pinConversation(conv.id, e)}
                        onDelete={(e) => deleteConversation(conv.id, e)}
                        onRename={(title) => void renameConversation(conv.id, title)}
                      />
                    ))}
                  </div>
                ))}
              </>
            )}
          </nav>
        )}

        {/* ── User profile (bottom of sidebar) ────────────────────── */}
        <div className="sidebar-user-wrap" ref={profileMenuRef}>

          {/* Profile menu popover (above the profile strip) */}
          {profileMenuOpen && (
            <div className="sidebar-profile-menu">
              <button
                className="sidebar-profile-menu-item"
                onClick={() => { setProfileMenuOpen(false); setView('account') }}
              >
                <AccountIcon /> My Account
              </button>
              {user.email === 'jomael@outdoorequipped.com' && (
                <>
                  <button
                    className="sidebar-profile-menu-item"
                    onClick={() => { setProfileMenuOpen(false); setView('userlogs') }}
                  >
                    <UsersIcon /> User Logs
                  </button>
                  <button
                    className="sidebar-profile-menu-item"
                    onClick={() => { setProfileMenuOpen(false); setView('conversations') }}
                  >
                    <ChatLogsIcon /> Conversation Logs
                  </button>
                </>
              )}
              <div className="sidebar-profile-menu-divider" />
              <button
                className="sidebar-profile-menu-item sidebar-profile-menu-item--danger"
                onClick={() => void logout()}
              >
                <SignOutIcon /> Sign out
              </button>
            </div>
          )}

          <button
            className={`sidebar-user${sidebarOpen ? '' : ' sidebar-user--collapsed'}`}
            onClick={() => setProfileMenuOpen((o) => !o)}
            title={sidebarOpen ? 'Account options' : (nickname ?? user.name)}
          >
            {user.picture ? (
              <img
                className="sidebar-user-avatar"
                src={user.picture}
                alt={nickname ?? user.name}
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="sidebar-user-avatar sidebar-user-avatar--fallback">
                {(nickname ?? user.name).charAt(0).toUpperCase()}
              </div>
            )}
            {sidebarOpen && (
              <div className="sidebar-user-info">
                <span className="sidebar-user-name">{nickname ?? user.name}</span>
                <span className="sidebar-user-email">{user.email}</span>
              </div>
            )}
            {sidebarOpen && (
              <span className="sidebar-user-chevron" aria-hidden>
                <ChevronDownIcon />
              </span>
            )}
          </button>
        </div>
      </aside>

      {/* ── Main panel ──────────────────────────────────────────────── */}
      <main className="main-panel">

        {view === 'account' ? (

          /* ── Account settings page ────────────────────────────────── */
          <AccountPage
            user={user}
            onBack={() => setView('chat')}
            onNicknameChange={(name) => setNickname(name)}
          />

        ) : view === 'userlogs' ? (

          /* ── Admin: User Logs page (jomael only) ──────────────────── */
          <UserLogsPage
            user={user}
            onBack={() => setView('chat')}
          />

        ) : view === 'conversations' ? (

          /* ── Admin: Conversation Logs page (jomael only) ──────────── */
          <AdminConversationsPage onBack={() => setView('chat')} />

        ) : (
          /* ── Chat view ────────────────────────────────────────────── */
          <>
            {/* Header */}
            <header className="chat-header">
              {!sidebarOpen && (
                <button
                  className="sidebar-open-btn"
                  onClick={() => setSidebarOpen(true)}
                  title="Open sidebar"
                >
                  <MenuIcon />
                </button>
              )}
              <h1 className="chat-header-title">{activeTitle}</h1>
              {results.length > 0 && (
                <span className="chat-header-badge">
                  {results.length} row{results.length !== 1 ? 's' : ''}
                </span>
              )}
            </header>

            {isWelcomeState ? (
              /* ── Welcome / centered-input layout ─────────────────────── */
              <div className="welcome-center">
                <WelcomeScreen name={nickname ?? user.name} />
                <div className="input-area input-area--welcome">
                  {renderInputForm()}
                </div>
              </div>
            ) : (
              /* ── Normal chat layout ───────────────────────────────────── */
              <>
                <div className="chat-messages">
                  {loadingConv && (
                    <div className="conv-loading">
                      <span className="spinner spinner--sm" />
                      Loading conversation…
                    </div>
                  )}

                  {displayMessages.map((msg) => (
                    <Fragment key={msg.id}>
                      <MessageBubble msg={msg} />
                      {renderResultsCard(msg)}
                    </Fragment>
                  ))}

                  {showTyping && <TypingIndicator />}

                  {turnHasResults && results.length > 0 && conversationId && (
                    <ResultsCard
                      conversationId={conversationId}
                      rowCount={results.length}
                      columns={Object.keys(results[0])}
                      rows={results}
                      busy={busy}
                    />
                  )}

                  <div ref={bottomRef} />
                </div>

                <div className="input-area">
                  <JobChip
                    conversationId={conversationId}
                    checkKey={jobCheck}
                    onProgress={() => void refreshResults()}
                    onFinished={handleJobFinished}
                  />
                  {renderInputForm()}
                </div>
              </>
            )}
          </>
        )}

      </main>
    </div>
  )
}

// ── ConvItem ─────────────────────────────────────────────────────────────────

interface ConvItemProps {
  conv: ConversationSummary
  active: boolean
  onSelect: () => void
  onPin: (e: React.MouseEvent) => void
  onDelete: (e: React.MouseEvent) => void
  onRename: (newTitle: string) => void
}

function ConvItem({ conv, active, onSelect, onPin, onDelete, onRename }: ConvItemProps) {
  const [editing, setEditing]   = useState(false)
  const [draft,   setDraft]     = useState(conv.title)
  const inputRef                = useRef<HTMLInputElement>(null)

  // Keep draft in sync if parent updates the title (e.g. AI rename)
  useEffect(() => {
    if (!editing) setDraft(conv.title)
  }, [conv.title, editing])

  function startEdit(e: React.MouseEvent) {
    e.stopPropagation()
    setDraft(conv.title)
    setEditing(true)
    // Focus after render
    setTimeout(() => {
      inputRef.current?.select()
    }, 0)
  }

  function commit() {
    const trimmed = draft.trim()
    if (trimmed && trimmed !== conv.title) onRename(trimmed)
    setEditing(false)
  }

  function cancel() {
    setDraft(conv.title)
    setEditing(false)
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter')  { e.preventDefault(); commit() }
    if (e.key === 'Escape') { e.preventDefault(); cancel() }
  }

  if (editing) {
    return (
      <div className="conv-item conv-item--editing">
        <input
          ref={inputRef}
          className="conv-item-rename-input"
          value={draft}
          maxLength={100}
          autoFocus
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={commit}
          onClick={(e) => e.stopPropagation()}
        />
        <span className="conv-item-actions conv-item-actions--editing">
          <span
            className="conv-item-confirm"
            role="button"
            tabIndex={0}
            onMouseDown={(e) => { e.preventDefault(); commit() }}
            title="Save"
            aria-label="Save rename"
          >
            <RenameConfirmIcon />
          </span>
          <span
            className="conv-item-cancel"
            role="button"
            tabIndex={0}
            onMouseDown={(e) => { e.preventDefault(); cancel() }}
            title="Cancel"
            aria-label="Cancel rename"
          >
            ✕
          </span>
        </span>
      </div>
    )
  }

  return (
    <button
      className={`conv-item${active ? ' conv-item--active' : ''}`}
      onClick={onSelect}
      title={conv.title}
    >
      <span
        className="conv-item-title"
        onDoubleClick={startEdit}
      >
        {conv.title}
      </span>
      <span className="conv-item-actions">
        <span
          className="conv-item-rename"
          role="button"
          tabIndex={0}
          onClick={startEdit}
          onKeyDown={(e) => e.key === 'Enter' && startEdit(e as unknown as React.MouseEvent)}
          title="Rename conversation"
          aria-label="Rename conversation"
        >
          <PencilIcon />
        </span>
        <span
          className={`conv-item-pin${conv.pinned ? ' conv-item-pin--active' : ''}`}
          role="button"
          tabIndex={0}
          onClick={onPin}
          onKeyDown={(e) => e.key === 'Enter' && onPin(e as unknown as React.MouseEvent)}
          title={conv.pinned ? 'Unpin conversation' : 'Pin conversation'}
          aria-label={conv.pinned ? 'Unpin conversation' : 'Pin conversation'}
        >
          <PinIcon />
        </span>
        <span
          className="conv-item-delete"
          role="button"
          tabIndex={0}
          onClick={onDelete}
          onKeyDown={(e) => e.key === 'Enter' && onDelete(e as unknown as React.MouseEvent)}
          title="Delete conversation"
          aria-label="Delete conversation"
        >
          ✕
        </span>
      </span>
    </button>
  )
}

// ── WelcomeScreen ────────────────────────────────────────────────────────────

function WelcomeScreen({ name }: { name: string }) {
  const [content, setContent]   = useState<{ greeting: string; subtext: string } | null>(null)
  const [visible, setVisible]   = useState(false)

  useEffect(() => {
    setContent(null)
    setVisible(false)
    const hour = new Date().getHours()
    const params = new URLSearchParams({ hour: String(hour) })
    if (name) params.set('name', name)
    fetch(`/api/greeting?${params}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json() as Promise<{ greeting: string; subtext: string }>
      })
      .then((data) => { setContent(data) })
      .catch(() => { setContent(getStaticGreeting(name)) })
  }, [name])

  useEffect(() => {
    if (!content) return
    const t = setTimeout(() => setVisible(true), 40)
    return () => clearTimeout(t)
  }, [content])

  return (
    <div className="welcome-screen">
      <RadarLogoIcon className="welcome-icon" />
      <div className={`welcome-text${visible ? ' welcome-text--visible' : ''}`}>
        <h2 className="welcome-heading">
          {content?.greeting ?? ''}
        </h2>
        <p className="welcome-sub">
          {content?.subtext ?? ''}
        </p>
      </div>
    </div>
  )
}

// ── MessageBubble ────────────────────────────────────────────────────────────

function MessageBubble({ msg }: { msg: Message }) {
  if (msg.role === 'thinking') {
    return <ThinkingBubble text={msg.text} streaming={msg.streaming} />
  }
  if (msg.role === 'status') {
    return (
      <div className="msg-status">
        <span className="msg-status-dot" />
        <span>{msg.text}</span>
      </div>
    )
  }
  if (msg.role === 'system') {
    return (
      <div className="msg-system">
        <span>{msg.text}</span>
      </div>
    )
  }
  if (msg.role === 'user') {
    return (
      <div className="msg-row msg-row--user">
        <div className="msg-user-stack">
          {msg.upload && (
            <div className="upload-chip upload-chip--sent">
              <span className="attachment-chip-ext">{fileExtension(msg.upload.name)}</span>
              <span className="attachment-chip-meta">
                <span className="attachment-chip-name">{msg.upload.name}</span>
                <span className="attachment-chip-size">
                  {msg.upload.rowCount.toLocaleString()} row{msg.upload.rowCount !== 1 ? 's' : ''}
                </span>
              </span>
            </div>
          )}
          <div className="msg-bubble msg-bubble--user">
            <MessageContent text={msg.text} />
          </div>
        </div>
      </div>
    )
  }
  // assistant
  return (
    <div className="msg-row msg-row--assistant">
      <div className="msg-avatar" aria-hidden>
        <RadarLogoIcon />
      </div>
      <div className="msg-bubble-wrapper">
        {(msg.text || msg.streaming) && (
          <div className="msg-bubble msg-bubble--assistant">
            <MessageContent text={msg.text} streaming={msg.streaming} />
          </div>
        )}
        {msg.attachments && msg.attachments.length > 0 && (
          <div className="attachment-list">
            {msg.attachments.map((a) => <AttachmentChip key={a.id} file={a} />)}
          </div>
        )}
        {!msg.streaming && msg.text.trim() && (
          <div className="msg-actions">
            {msg.duration != null && (
              <span className="msg-duration" title="Time to respond">
                <ClockIcon />
                {formatDuration(msg.duration)}
              </span>
            )}
            <CopyButton text={msg.text} />
          </div>
        )}
      </div>
    </div>
  )
}

// ── Duration formatting ───────────────────────────────────────────────────────

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

// ── Message content ──────────────────────────────────────────────────────────

function MessageContent({ text, streaming }: { text: string; streaming?: boolean }) {
  return (
    <span
      className={`msg-content${streaming ? ' msg-content--streaming' : ''}`}
      dangerouslySetInnerHTML={{
        __html:
          renderMarkdown(text.trim()) +
          (streaming ? '<span class="cursor-blink">▌</span>' : ''),
      }}
    />
  )
}

// ── ThinkingBubble ───────────────────────────────────────────────────────────

function ThinkingBubble({ text, streaming }: { text: string; streaming?: boolean }) {
  // Always start collapsed — user can expand manually
  const [expanded, setExpanded]       = useState(false)
  const [displayLine, setDisplayLine] = useState('')
  // Bumped only when a brand-new line starts → re-mounts the span → CSS animation fires
  const [lineKey, setLineKey]         = useState(0)
  const prevLineCountRef              = useRef(0)

  // Keep the collapsed preview updated and animate on new lines
  useEffect(() => {
    if (!streaming) return
    const lines  = text.split('\n').map((s) => s.trim()).filter(Boolean)
    const latest = lines.at(-1) ?? ''
    const count  = lines.length

    if (count > prevLineCountRef.current) {
      // A new line just started — trigger the slide-in animation
      setLineKey((k) => k + 1)
      prevLineCountRef.current = count
    }
    setDisplayLine(latest)
  }, [text, streaming])

  // Reset counter when a turn ends so the next turn starts fresh
  useEffect(() => {
    if (!streaming) prevLineCountRef.current = 0
  }, [streaming])

  return (
    <div className="thinking-wrap">
      <button
        type="button"
        className="thinking-header"
        onClick={() => setExpanded((e) => !e)}
        aria-expanded={expanded}
      >
        <span className={`thinking-orb${streaming ? ' thinking-orb--pulse' : ''}`} />
        <span className="thinking-label">
          {streaming && !expanded ? (
            // Collapsed while streaming: live preview of the current line
            <span key={lineKey} className="thinking-preview">
              {displayLine || 'Thinking…'}
            </span>
          ) : streaming ? (
            // Expanded while streaming
            'Thinking…'
          ) : (
            // Done
            'View reasoning'
          )}
        </span>
        <span className="thinking-chevron" aria-hidden>
          <ChevronDownIcon />
        </span>
      </button>

      {expanded && (
        <div className="thinking-body">
          <MessageContent text={text} streaming={streaming} />
        </div>
      )}
    </div>
  )
}

// ── TypingIndicator ──────────────────────────────────────────────────────────

function TypingIndicator() {
  return (
    <div className="msg-row msg-row--assistant">
      <div className="msg-avatar" aria-hidden>
        <RadarLogoIcon />
      </div>
      <div className="msg-bubble msg-bubble--assistant">
        <span className="typing-dots" aria-label="Booth Radar is thinking">
          <span /><span /><span />
        </span>
      </div>
    </div>
  )
}

// ── ResultsTable ─────────────────────────────────────────────────────────────

function columnLabel(key: string): string {
  return key.charAt(0).toUpperCase() + key.slice(1)
}

interface ResultsCardProps {
  conversationId: string
  /** The reply the table belongs to; none while its turn is still running. */
  turnId?: string
  rowCount: number
  columns: string[]
  /** Small tables with rows render inline; the others are a download. */
  rows?: ResultRow[]
  busy: boolean
}

/** One reply's results: a small table inline, or a card with the CSV download. */
function ResultsCard({ conversationId, turnId, rowCount, columns, rows, busy }: ResultsCardProps) {
  const count = `${rowCount.toLocaleString()} row${rowCount !== 1 ? 's' : ''}`
  if (rows && rowCount <= MAX_INLINE_ROWS && !isProductTable(columns)) {
    return (
      <div className="results-block">
        <p className="results-label">📊 {count} collected</p>
        <ResultsTable results={rows} />
        <ExportButton conversationId={conversationId} turnId={turnId} />
      </div>
    )
  }
  return (
    <div className="results-block">
      <div className="results-file">
        <div className="results-file-icon" aria-hidden>📄</div>
        <div className="results-file-body">
          <p className="results-file-title">{count} collected</p>
          <p className="results-file-columns">{columns.map(columnLabel).join(' · ')}</p>
          {busy ? (
            <p className="results-file-note">The CSV file is ready to download when Booth Radar finishes.</p>
          ) : isProductTable(columns) ? (
            <p className="results-file-note">Product details are too long to show here, so the full table is a CSV file.</p>
          ) : (
            <p className="results-file-note">Too many rows to show here, so the full table is a CSV file.</p>
          )}
        </div>
        {!busy && <ExportButton conversationId={conversationId} turnId={turnId} label="⬇ Download CSV" />}
      </div>
    </div>
  )
}

function ResultsTable({ results }: { results: ResultRow[] }) {
  const columns = Object.keys(results[0] ?? {})
  return (
    <div className="results-table-wrap">
      <table className="results-table">
        <thead>
          <tr>
            <th>#</th>
            {columns.map((c) => <th key={c}>{columnLabel(c)}</th>)}
          </tr>
        </thead>
        <tbody>
          {results.map((r, i) => (
            <tr key={i}>
              <td>{i + 1}</td>
              {columns.map((c) => <td key={c}>{r[c]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── AttachmentChip ───────────────────────────────────────────────────────────

function formatBytes(n: number) {
  if (n < 1024)        return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

function fileExtension(name: string) {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toUpperCase() : 'FILE'
}

function AttachmentChip({ file }: { file: Attachment }) {
  const [enlarged, setEnlarged] = useState(false)
  const closeLightbox = useCallback(() => setEnlarged(false), [])

  if (file.mime?.startsWith('image/')) {
    return (
      <div className="attachment-image">
        <button
          type="button"
          className="attachment-image-open"
          onClick={() => setEnlarged(true)}
          title="Click to enlarge"
        >
          <img
            src={`/api/files/${file.id}`}
            alt={file.name}
            className="attachment-image-preview"
          />
        </button>
        {enlarged && <ImageLightbox src={`/api/files/${file.id}`} alt={file.name} onClose={closeLightbox} />}
        <a
          className="attachment-image-download"
          href={`/api/files/${file.id}`}
          download={file.name}
          title={`Download ${file.name}`}
        >
          <DownloadIcon />
          <span>{file.name}</span>
          <span className="attachment-chip-size">{formatBytes(file.size)}</span>
        </a>
      </div>
    )
  }

  const ext = fileExtension(file.name)
  return (
    <a
      className="attachment-chip"
      href={`/api/files/${file.id}`}
      download={file.name}
      title={`Download ${file.name}`}
    >
      <span className="attachment-chip-ext">{ext}</span>
      <span className="attachment-chip-meta">
        <span className="attachment-chip-name">{file.name}</span>
        <span className="attachment-chip-size">{formatBytes(file.size)}</span>
      </span>
      <span className="attachment-chip-icon"><DownloadIcon /></span>
    </a>
  )
}

// ── CopyButton ───────────────────────────────────────────────────────────────

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)

  function handleCopy() {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }).catch(() => {})
  }

  return (
    <button
      type="button"
      className={`copy-btn${copied ? ' copy-btn--copied' : ''}`}
      onClick={handleCopy}
      title={copied ? 'Copied!' : 'Copy response'}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
      <span className="copy-btn-label">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  )
}

// ── Icon & Logo components ───────────────────────────────────────────────────

function RadarLogoIcon({ className }: { className?: string }) {
  return (
    <img
      src="/logo.webp"
      alt="Booth Radar"
      className={`radar-logo${className ? ` ${className}` : ''}`}
      aria-hidden="true"
      draggable={false}
    />
  )
}

function SendIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <line x1="22" y1="2" x2="11" y2="13" />
      <polygon points="22 2 15 22 11 13 2 9 22 2" />
    </svg>
  )
}

function PaperclipIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
    </svg>
  )
}

function StopIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
      <rect x="4" y="4" width="16" height="16" rx="2.5" />
    </svg>
  )
}

function PlusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.5" strokeLinecap="round">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  )
}

function PinIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="12" y1="17" x2="12" y2="22" />
      <path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z" />
    </svg>
  )
}

function CollapseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="15 18 9 12 15 6" />
    </svg>
  )
}

function ExpandIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="9 18 15 12 9 6" />
    </svg>
  )
}

function MenuIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round">
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  )
}


function CopyIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  )
}

function ChevronDownIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="6 9 12 15 18 9" />
    </svg>
  )
}

function DownloadIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  )
}

function SignOutIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  )
}

function AccountIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  )
}

function UsersIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  )
}

function ChatLogsIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      <line x1="8" y1="9" x2="16" y2="9" />
      <line x1="8" y1="13" x2="13" y2="13" />
    </svg>
  )
}

function ClockIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  )
}

function SunIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="4" />
      <line x1="12" y1="2"  x2="12" y2="4" />
      <line x1="12" y1="20" x2="12" y2="22" />
      <line x1="4.22" y1="4.22"  x2="5.64" y2="5.64" />
      <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
      <line x1="2"  y1="12" x2="4"  y2="12" />
      <line x1="20" y1="12" x2="22" y2="12" />
      <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
      <line x1="18.36" y1="5.64"  x2="19.78" y2="4.22" />
    </svg>
  )
}

function MoonIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  )
}

function PencilIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  )
}

function RenameConfirmIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  )
}
