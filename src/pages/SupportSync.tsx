import { useState } from 'react'
import { useStore } from '../lib/store'
import { PageHead } from '../components/ui'
import ItSupport from './ItSupport'
import SyncConflicts from './SyncConflicts'

/** IT Support & Sync: residents' help requests and offline sync conflicts, in one place (Admin only). */
export default function SupportSync({ initial = 'support' }: { initial?: 'support' | 'sync' }) {
  const { data, conflictCount } = useStore()
  const [tab, setTab] = useState(initial)
  const openSupport = data.support.filter((s) => s.status === 'OPEN').length
  const count = (n: number) => (n > 0 ? <span className="tab-count">{n}</span> : null)
  return (
    <div className="page">
      <PageHead title="IT Support & Sync" subtitle="Residents' help requests and offline data conflicts that need the Admin's attention." />
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'support'} className={tab === 'support' ? 'on' : ''} onClick={() => setTab('support')}>
          Support Requests {count(openSupport)}
        </button>
        <button role="tab" aria-selected={tab === 'sync'} className={tab === 'sync' ? 'on' : ''} onClick={() => setTab('sync')}>
          Sync Conflicts {count(conflictCount)}
        </button>
      </div>
      {tab === 'support' ? <ItSupport embedded /> : <SyncConflicts embedded />}
    </div>
  )
}
