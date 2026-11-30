import { useState } from 'react'
import './ExportButton.css'

interface Props {
  conversationId: string
  /** The reply whose table to download; its snapshot, or the current table for the latest reply. */
  turnId?: string
  label?: string
}

export default function ExportButton({ conversationId, turnId, label = '⬇ Export CSV' }: Props) {
  const [loading, setLoading] = useState(false)

  async function handleExport() {
    setLoading(true)
    try {
      const query = turnId ? `?turn=${encodeURIComponent(turnId)}` : ''
      const res = await fetch(`/api/conversations/${conversationId}/export${query}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `booth-radar-${conversationId}.csv`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      console.error('export failed', err)
    } finally {
      setLoading(false)
    }
  }

  return (
    <button className="export-btn" onClick={handleExport} disabled={loading}>
      {loading ? 'Exporting…' : label}
    </button>
  )
}
