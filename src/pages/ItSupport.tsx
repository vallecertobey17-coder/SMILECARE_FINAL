import { useState } from 'react'
import { CheckCircle2, LifeBuoy } from 'lucide-react'
import { useStore } from '../lib/store'
import { Badge, Empty, PageHead, StatCard, useToast } from '../components/ui'
import { fmtDate } from '../lib/utils'

/** Help requests residents send from the Help page (account, sign-in, app problems). Admin only. */
export default function ItSupport({ embedded }: { embedded?: boolean } = {}) {
  const { data, update, readOnly } = useStore()
  const toast = useToast()
  const [show, setShow] = useState<'OPEN' | 'RESOLVED' | ''>('OPEN')
  const [resolving, setResolving] = useState<string | null>(null)

  const all = [...data.support].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const open = all.filter((s) => s.status === 'OPEN').length
  const list = all.filter((s) => !show || s.status === show)

  async function resolve(id: string) {
    setResolving(id)
    try {
      await update('support', id, { status: 'RESOLVED' })
      toast('Support request resolved')
    } catch (e: any) {
      toast(e.message, 'err')
    } finally {
      setResolving(null)
    }
  }

  return (
    <div className={embedded ? 'stack' : 'page'}>
      {embedded ? (
        <p className="muted small" style={{ margin: 0 }}>Help requests residents send from the Help page. Mark each one resolved once it's handled.</p>
      ) : (
        <PageHead title="IT Support Requests" subtitle="Help requests residents send from the Help page. Mark each one resolved once it's handled." />
      )}

      <div className="stats stats-2">
        <StatCard icon={<LifeBuoy size={24} />} label="Open requests" value={open} note="Waiting for MHO IT" />
        <StatCard icon={<CheckCircle2 size={24} />} label="Resolved" value={all.length - open} note="Handled requests" />
      </div>

      <div className="tabs">
        {([['OPEN', 'Open'], ['RESOLVED', 'Resolved'], ['', 'All']] as const).map(([v, label]) => (
          <button key={label} className={show === v ? 'on' : ''} onClick={() => setShow(v)}>{label}</button>
        ))}
      </div>

      <section className="card">
        {list.length === 0 && <Empty text={show === 'OPEN' ? 'No open support requests.' : 'No support requests here.'} />}
        {list.map((s) => (
          <div key={s.id} className="req">
            <span className="grow">
              <b>{s.name}</b>{' '}
              <span className="muted small">
                {s.email}{s.mobile ? ` • ${s.mobile}` : ''} • {fmtDate(s.createdAt)}
              </span>
              {s.address && <small className="muted">{s.address}</small>}
              <small>{s.message}</small>
            </span>
            <Badge status={s.status === 'OPEN' ? 'PENDING' : 'COMPLETED'} />
            {!readOnly && s.status === 'OPEN' && (
              <button className="btn btn-outline sm" disabled={resolving === s.id} onClick={() => resolve(s.id)}>
                {resolving === s.id ? 'Resolving…' : 'Resolve'}
              </button>
            )}
          </div>
        ))}
      </section>
    </div>
  )
}
