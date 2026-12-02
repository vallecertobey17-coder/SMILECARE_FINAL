import type { ReactNode } from 'react'

/**
 * Renders the Smile Assistant's light Markdown (bold, italics, `code`, bullet and
 * numbered lists, short headings) as clean React elements. No HTML is injected,
 * so a reply can never run code in the page.
 */

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = []
  // **bold**, *italic*, `code`
  const re = /(\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|`([^`]+)`)/g
  let last = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const k = `${keyBase}-${i++}`
    if (m[2] !== undefined) out.push(<b key={k}>{m[2]}</b>)
    else if (m[3] !== undefined) out.push(<em key={k}>{m[3]}</em>)
    else if (m[4] !== undefined) out.push(<code key={k}>{m[4]}</code>)
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

type Block =
  | { kind: 'p'; text: string }
  | { kind: 'h'; text: string }
  | { kind: 'ul'; items: string[][] }
  | { kind: 'ol'; items: string[][] }

function parse(src: string): Block[] {
  const blocks: Block[] = []
  for (const raw of src.replace(/\r/g, '').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const prev = blocks[blocks.length - 1]
    // An indented line right after a list item continues that item (e.g. its hours and status)
    if (/^\s{2,}\S/.test(raw) && (prev?.kind === 'ul' || prev?.kind === 'ol')) {
      prev.items[prev.items.length - 1].push(line)
      continue
    }
    const bullet = line.match(/^(?:[•\-*]|·)\s+(.*)$/)
    const numbered = line.match(/^\d+[.)]\s+(.*)$/)
    // A line that is only bold text ending in ':' (e.g. **Active Today:**) or a Markdown heading
    const heading = line.match(/^\*\*([^*]+?):?\*\*:?$/) || line.match(/^#{1,4}\s+(.*)$/)
    if (bullet) {
      if (prev?.kind === 'ul') prev.items.push([bullet[1]])
      else blocks.push({ kind: 'ul', items: [[bullet[1]]] })
    } else if (numbered) {
      if (prev?.kind === 'ol') prev.items.push([numbered[1]])
      else blocks.push({ kind: 'ol', items: [[numbered[1]]] })
    } else if (heading) {
      blocks.push({ kind: 'h', text: heading[1].replace(/:$/, '') })
    } else {
      blocks.push({ kind: 'p', text: line })
    }
  }
  return blocks
}

export function ChatText({ text }: { text: string }) {
  const blocks = parse(text)
  return (
    <div className="chat-text">
      {blocks.map((b, i) => {
        const k = `b${i}`
        if (b.kind === 'h') return <p key={k} className="chat-h">{inline(b.text, k)}</p>
        if (b.kind === 'ul' || b.kind === 'ol') {
          const items = b.items.map(([first, ...rest], j) => (
            <li key={j}>
              {inline(first, `${k}-${j}`)}
              {rest.map((sub, x) => (
                <span key={x} className="chat-sub">{inline(sub, `${k}-${j}-${x}`)}</span>
              ))}
            </li>
          ))
          return b.kind === 'ul' ? <ul key={k}>{items}</ul> : <ol key={k}>{items}</ol>
        }
        const isNote = /^\*[^*]/.test(b.text) && b.text.endsWith('*')
        return <p key={k} className={isNote ? 'chat-note-line' : undefined}>{inline(b.text, k)}</p>
      })}
    </div>
  )
}
