function escapeHtml(s: string) {
  return s
    .replace(/&/g,  '&amp;')
    .replace(/</g,  '&lt;')
    .replace(/>/g,  '&gt;')
    .replace(/"/g,  '&quot;')
    .replace(/'/g,  '&#39;')
}

/** Render a chat message to HTML. The input is escaped first, so the result is safe to inject. */
export function renderMarkdown(text: string) {
  let html = escapeHtml(text)

  html = html.replace(/```([\s\S]*?)```/g, (_, code: string) =>
    `<pre class="code-block"><code>${code.replace(/^\n/, '')}</code></pre>`,
  )

  html = html.replace(/`([^`\n]+)`/g, '<code class="code-inline">$1</code>')

  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')

  html = html.replace(
    /(https?:\/\/[^\s<"]+[^\s<.,;:!?)\]'"&])/g,
    '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>',
  )

  html = html.replace(/\n/g, '<br/>')

  return html
}
