import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AlertTriangle, Maximize2, Send, X } from 'lucide-react'
import { apiRequest } from '../../lib/api'
import { useStore } from '../../lib/store'
import { useResident } from './context'
import { fmtDate, fmtTime, isoDate } from '../../lib/utils'
import { NON_DIAGNOSTIC_DISCLAIMER } from '../../config'
import { ChatText } from '../../components/ChatText'
import { Mascot } from '../../components/Mascot'

type Msg = { role: 'user' | 'assistant'; content: string }
const CHIPS = [
  'Rolling Botika schedule',
  'Is Losartan available?',
  'How does E-Pila priority work?',
  'Book a consultation',
]

export default function AskSmile({
  compact,
  onClose,
  onOpenPage,
}: {
  compact?: boolean
  onClose?: () => void
  onOpenPage?: () => void
} = {}) {
  const { data, online } = useStore()
  const { resident } = useResident()
  const first = resident.name.split(' ')[0]
  const [msgs, setMsgs] = useState<Msg[]>([
    {
      role: 'assistant',
      content: `Magandang araw, ${first}! I am the **Smile Health Assistant** for the Taytay Municipal Health Office Rolling Botika. Ask me about barangay schedules, medicine availability, or E-Pila queuing!`,
    },
  ])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const chatRef = useRef<HTMLElement>(null)
  const [fitHeight, setFitHeight] = useState<number | null>(null)

  // Scroll only the conversation (scrollIntoView also moved the whole page on phones)
  useEffect(() => {
    const body = bodyRef.current
    if (body) body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' })
  }, [msgs])

  // Full page on phones: fill exactly the space between the page title and the bottom bar
  useEffect(() => {
    if (compact) return
    const fit = () => {
      const el = chatRef.current
      if (!el || !window.matchMedia('(max-width: 640px)').matches) return setFitHeight(null)
      // Both measured in the same (page-top) coordinates; the bottom bar is fixed to the screen
      const top = el.getBoundingClientRect().top + window.scrollY
      const nav = document.querySelector('.bn-fixed')
      const navTop = nav ? nav.getBoundingClientRect().top : window.innerHeight
      setFitHeight(Math.max(300, Math.round(navTop - top - 12)))
    }
    fit()
    const t = setTimeout(fit, 300)
    window.addEventListener('resize', fit)
    return () => {
      clearTimeout(t)
      window.removeEventListener('resize', fit)
    }
  }, [compact])

  function offlineFallbackAnswer(q: string): string {
    const today = isoDate()
    const schedules = data.services.filter((s) => s.date >= today && s.status !== 'CANCELLED').slice(0, 4)
    const lower = q.toLowerCase()
    const med = data.medicines.find((m) => lower.includes(m.name.toLowerCase().split(' ')[0]))
    if (med) {
      return `${med.name} (${med.strength}): ${med.totalAvailable ?? med.stock} ${med.unit} cached in local availability. ${med.purpose ?? ''} (Offline cached info — consult an MHO physician for clinical advice.)`
    }
    if (/sched|where|when|saan|kailan|botika/i.test(lower)) {
      return schedules.length
        ? `Cached Rolling Botika schedules:\n${schedules.map((s) => `• ${fmtDate(s.date)} ${fmtTime(s.start)}-${fmtTime(s.end)}: ${s.name} at ${s.location}`).join('\n')}`
        : 'Check the Schedule tab for cached Rolling Botika stops.'
    }
    return 'You are currently offline. You can still browse cached Rolling Botika schedules, your Health History, and your offline QR Health ID Pass. Non-diagnostic guidance only — call 911 for emergencies.'
  }

  async function ask(text: string) {
    const q = text.trim()
    if (!q || busy) return
    const nextHistory: Msg[] = [...msgs, { role: 'user', content: q }]
    setMsgs([...nextHistory, { role: 'assistant', content: '' }])
    setInput('')
    setBusy(true)

    try {
      const resp = await apiRequest<{ reply: string; disclaimer: string }>('/chatbot/message', {
        method: 'POST',
        body: {
          message: q,
          history: nextHistory.slice(1).slice(-6),
        },
      })
      setMsgs((m) => [...m.slice(0, -1), { role: 'assistant', content: resp.reply }])
    } catch {
      setMsgs((m) => [...m.slice(0, -1), { role: 'assistant', content: offlineFallbackAnswer(q) }])
    } finally {
      setBusy(false)
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    ask(input)
  }

  const chat = (
    <section
      ref={chatRef}
      style={fitHeight ? { height: fitHeight } : undefined}
      className={`chat card ask-chat ${compact ? 'ask-pop' : ''}`}
      role={compact ? 'dialog' : undefined}
      aria-label={compact ? 'Smile Health Assistant' : undefined}
    >
      <div className="chat-head">
        <span className="avatar mascot-avatar">
          <Mascot pose="head" height={40} decorative />
        </span>
        <span className="grow">
          <b>SMILE</b>
          <small className="muted online">
            <i className="online-dot" />
            {online ? 'Health Assistant • Online' : 'Health Assistant • Offline'}
          </small>
        </span>
        {compact && onOpenPage && (
          <button type="button" className="link small open-full" onClick={onOpenPage} aria-label="Open full page" title="Open full page">
            <Maximize2 size={16} />
            <span className="open-full-text">Open full page</span>
          </button>
        )}
        {compact && onClose && (
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close Smile Assistant">
            <X size={20} />
          </button>
        )}
      </div>

      <div className="chat-body" aria-live="polite" ref={bodyRef}>
        {msgs.length <= 1 && (
          <div className="chat-welcome" aria-hidden="true">
            <Mascot pose="hello" height={compact ? 96 : 124} decorative />
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`} style={m.role === 'user' ? { whiteSpace: 'pre-wrap' } : undefined}>
            {!m.content ? (
              <span className="typing">
                <Mascot pose="think" height={36} className="typing-mascot" decorative /> SMILE is checking Taytay MHO records…
              </span>
            ) : m.role === 'assistant' ? (
              <ChatText text={m.content} />
            ) : (
              m.content
            )}
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <div className="suggest">
        <span className="suggest-label">Suggested</span>
        <div className="suggest-row" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {CHIPS.map((c) => (
            <button key={c} type="button" className="suggest-chip" onClick={() => ask(c)} disabled={busy}>
              {c}
            </button>
          ))}
        </div>
      </div>

      <form className="chat-input" onSubmit={submit}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about schedules, E-Pila, or medicines…"
          aria-label="Ask Smile Assistant"
          autoFocus={compact}
        />
        <button className="send-btn" disabled={!input.trim() || busy} aria-label="Send">
          <Send size={18} />
        </button>
      </form>
      <p className="chat-note">{NON_DIAGNOSTIC_DISCLAIMER}</p>
    </section>
  )

  if (compact) return chat

  return (
    <div className="page rpage ask-page">
      <div className="page-head" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 className="rtitle">Smile Assistant</h1>
          <p>Schedules, E-Pila, and medicine inquiries.</p>
        </div>
        <span className="status-pill good">
          <AlertTriangle size={14} /> Guidance Only • Call 911 for Emergencies
        </span>
      </div>
      {chat}
    </div>
  )
}
