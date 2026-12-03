import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, GitCompare, RefreshCw } from 'lucide-react'
import { apiRequest } from '../lib/api'
import { useStore } from '../lib/store'
import type { SyncConflictRecord } from '../lib/types'
import { Empty, Modal, PageHead, StatCard, useToast } from '../components/ui'
import { fmtDate } from '../lib/utils'

export default function SyncConflicts({ embedded }: { embedded?: boolean } = {}) {
  const { refreshAll } = useStore()
  const toast = useToast()
  const [items, setItems] = useState<SyncConflictRecord[]>([])
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'OPEN' | 'RESOLVED'>('ALL')
  const [loading, setLoading] = useState(true)
  const [merging, setMerging] = useState<SyncConflictRecord | null>(null)
  const [mergedJson, setMergedJson] = useState('')
  const [mergeNotes, setMergeNotes] = useState('')
  const [mergeErr, setMergeErr] = useState('')

  const loadConflicts = useCallback(async () => {
    setLoading(true)
    try {
      // Always load everything so the Open / Resolved / Total counts stay correct; filter on screen
      const res = await apiRequest<{ items: SyncConflictRecord[] }>('/sync/conflicts')
      setItems(res.items || [])
    } catch (e: unknown) {
      toast(e instanceof Error ? e.message : 'Unable to load sync conflicts', 'err')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    loadConflicts()
  }, [loadConflicts])

  async function resolve(conflictId: string, action: 'KEEP_SERVER' | 'APPLY_INCOMING' | 'MANUAL_MERGE', mergedPayload?: Record<string, unknown>, notes?: string) {
    try {
      await apiRequest(`/sync/conflicts/${conflictId}/resolve`, {
        method: 'POST',
        body: { action, mergedPayload, notes },
      })
      toast(`Conflict resolved (${action.replace('_', ' ')})`)
      setMerging(null)
      await loadConflicts()
      await refreshAll()
    } catch (e: unknown) {
      toast(e instanceof Error ? e.message : 'Resolution failed', 'err')
    }
  }

  const openCount = items.filter((c) => c.status === 'OPEN').length
  const resolvedCount = items.length - openCount
  const shown =
    filterStatus === 'OPEN' ? items.filter((c) => c.status === 'OPEN') : filterStatus === 'RESOLVED' ? items.filter((c) => c.status !== 'OPEN') : items

  return (
    <div className={embedded ? 'stack' : 'page'}>
      {embedded ? (
        <div className="card-head" style={{ alignItems: 'center' }}>
          <p className="muted small" style={{ margin: 0 }}>When two devices change the same record while offline, the differences wait here for review.</p>
          <button type="button" className="btn btn-outline sm" onClick={loadConflicts}>
            <RefreshCw size={16} /> Refresh
          </button>
        </div>
      ) : (
        <PageHead
          title="Sync Conflicts"
          subtitle="Review and resolve offline device conflicts."
          action={
            <button type="button" className="btn btn-outline" onClick={loadConflicts}>
              <RefreshCw size={16} /> Refresh
            </button>
          }
        />
      )}

      <div className="stats stats-3">
        <StatCard
          icon={<AlertTriangle size={22} />}
          tone="amber"
          label="Open"
          value={openCount}
          note="Needs review"
          onClick={() => setFilterStatus(filterStatus === 'OPEN' ? 'ALL' : 'OPEN')}
          active={filterStatus === 'OPEN'}
        />
        <StatCard
          icon={<CheckCircle2 size={22} />}
          label="Resolved"
          value={resolvedCount}
          note="Completed"
          onClick={() => setFilterStatus(filterStatus === 'RESOLVED' ? 'ALL' : 'RESOLVED')}
          active={filterStatus === 'RESOLVED'}
        />
        <StatCard
          icon={<GitCompare size={22} />}
          label="Total"
          value={items.length}
          note="All synced devices"
          onClick={() => setFilterStatus('ALL')}
          active={filterStatus === 'ALL'}
        />
      </div>

      {!loading && items.length === 0 && (
        <section className="card">
          <Empty text="All field devices are in sync — no conflicts found." />
        </section>
      )}

      <div className="stack">
        {items.length > 0 && shown.length === 0 && (
          <section className="card">
            <Empty text={filterStatus === 'OPEN' ? 'No open conflicts — everything has been reviewed.' : 'No resolved conflicts yet.'} />
          </section>
        )}
        {shown.map((c) => (
          <section key={c.conflict_id} className="card stack">
            <div className="card-head" style={{ flexWrap: 'wrap', gap: 10 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className={`status-pill ${c.status === 'OPEN' ? 'crit' : 'good'}`}>{c.status}</span>
                  <span className="status-pill warn">{c.conflict_reason}</span>
                  <b>
                    {c.entity_type} #{c.entity_id}
                  </b>
                </div>
                <p className="muted small" style={{ marginTop: 4 }}>
                  Submitted by <b>{c.submitted_by_name || `User #${c.submitted_by_user_id}`}</b> • Device{' '}
                  <span className="mono">{c.device_id || 'unknown'}</span> • {fmtDate(c.created_at)}
                </p>
              </div>

              {c.status === 'OPEN' && (
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn btn-outline sm"
                    onClick={() => resolve(c.conflict_id, 'KEEP_SERVER', undefined, 'Retained authoritative server state')}
                  >
                    Keep Server
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary sm"
                    onClick={() => resolve(c.conflict_id, 'APPLY_INCOMING', undefined, 'Applied incoming field mutation')}
                  >
                    Apply Incoming
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost sm"
                    onClick={() => {
                      setMergeErr('')
                      setMerging(c)
                      setMergedJson(JSON.stringify({ ...c.serverSnapshot, ...c.incomingPayload }, null, 2))
                      setMergeNotes('')
                    }}
                  >
                    Manual Merge
                  </button>
                </div>
              )}
            </div>

            <div className="diff-grid">
              <div>
                <small className="muted" style={{ fontWeight: 700, display: 'block', marginBottom: 6 }}>
                  AUTHORITATIVE SERVER SNAPSHOT
                </small>
                <pre className="diff-box">{JSON.stringify(c.serverSnapshot, null, 2)}</pre>
              </div>
              <div>
                <small className="muted" style={{ fontWeight: 700, display: 'block', marginBottom: 6 }}>
                  INCOMING OFFLINE FIELD PAYLOAD
                </small>
                <pre className="diff-box">{JSON.stringify(c.incomingPayload, null, 2)}</pre>
              </div>
            </div>

            {c.resolution_notes && (
              <div className="muted small">
                <b>Resolution note:</b> {c.resolution_notes}
              </div>
            )}
          </section>
        ))}
      </div>

      <Modal
        open={!!merging}
        wide
        title="Manual Conflict Merge"
        subtitle={merging ? `${merging.entity_type} #${merging.entity_id}` : ''}
        onClose={() => setMerging(null)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setMerging(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                if (!merging) return
                try {
                  const parsed = JSON.parse(mergedJson) as Record<string, unknown>
                  resolve(merging.conflict_id, 'MANUAL_MERGE', parsed, mergeNotes || 'Manually merged by Administrator')
                } catch {
                  setMergeErr('Merged JSON must be valid JSON syntax.')
                }
              }}
            >
              Commit Merged Record
            </button>
          </>
        }
      >
        <div className="stack">
          <label className="input-field">
            <span>Merged JSON Payload</span>
            <textarea
              rows={10}
              style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12.5 }}
              value={mergedJson}
              onChange={(e) => setMergedJson(e.target.value)}
            />
          </label>
          <label className="input-field">
            <span>Audit Resolution Notes</span>
            <input
              value={mergeNotes}
              onChange={(e) => setMergeNotes(e.target.value)}
              placeholder="Explain why fields were merged..."
            />
          </label>
          {mergeErr && <div className="alert alert-err">{mergeErr}</div>}
        </div>
      </Modal>
    </div>
  )
}
