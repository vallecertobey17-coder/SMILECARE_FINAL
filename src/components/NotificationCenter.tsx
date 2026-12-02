import { useCallback, useEffect, useRef, useState } from 'react'
import { playNotifySound } from '../lib/sound'
import { Bell, CheckCheck, Settings } from 'lucide-react'
import { apiRequest } from '../lib/api'
import type { NotificationRecord } from '../lib/types'
import { fmtDate } from '../lib/utils'

const CATEGORY_LABEL: Record<string, string> = {
  NEAR_EXPIRY: 'Expiring soon',
  LOW_STOCK: 'Low stock',
  STOCK_MOVEMENT: 'Stock update',
  EPILA_QUEUE: 'E-Pila',
  ANNOUNCEMENT: 'Announcement',
  APPOINTMENT: 'Appointment',
  VERIFICATION: 'Account',
  SYSTEM: 'System',
}
const categoryLabel = (c: string) =>
  CATEGORY_LABEL[c] ?? c.toLowerCase().replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase())

export function NotificationCenter({ onNavigate, settingsRoute }: { onNavigate: (route: string) => void; settingsRoute?: string }) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<NotificationRecord[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [filterCat, setFilterCat] = useState('')
  const prevUnread = useRef<number | null>(null)

  const loadNotifications = useCallback(async () => {
    try {
      const qs = filterCat ? `?category=${encodeURIComponent(filterCat)}` : ''
      const res = await apiRequest<{ unreadCount: number; items: NotificationRecord[] }>(`/notifications${qs}`, {
        cacheKey: `notif:list:${filterCat}`,
      })
      setItems(res.items || [])
      const next = res.unreadCount || 0
      if (prevUnread.current !== null && next > prevUnread.current) playNotifySound()
      prevUnread.current = next
      setUnreadCount(next)
    } catch {
      // Offline fallback keeps current list
    }
  }, [filterCat])

  useEffect(() => {
    loadNotifications()
    const timer = setInterval(loadNotifications, 20000)
    return () => clearInterval(timer)
  }, [loadNotifications])

  async function markAllRead() {
    await apiRequest('/notifications/read-all', { method: 'PATCH' }).catch(() => undefined)
    setItems((prev) => prev.map((x) => ({ ...x, is_read: 1 })))
    setUnreadCount(0)
  }

  async function clickItem(n: NotificationRecord) {
    if (!n.is_read) {
      await apiRequest(`/notifications/${n.id}/read`, { method: 'PATCH' }).catch(() => undefined)
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: 1 } : x)))
      setUnreadCount((c) => Math.max(0, c - 1))
    }
    setOpen(false)
    if (n.action_url) {
      const hashRoute = n.action_url.replace(/^\/?#?/, '')
      if (hashRoute) onNavigate(hashRoute)
    }
  }

  return (
    <div className="bell-wrap">
      <button
        type="button"
        className="icon-btn bell"
        onClick={() => {
          setOpen((v) => !v)
          if (!open) loadNotifications()
        }}
        aria-label={`Notifications (${unreadCount} unread)`}
      >
        <Bell size={20} />
        {unreadCount > 0 && <span className="bell-count">{unreadCount}</span>}
      </button>

      {open && (
        <>
          <div className="click-away" onClick={() => setOpen(false)} />
          <div className="dropdown" style={{ width: 'min(410px, calc(100vw - 24px))', right: 0 }}>
            <div className="dropdown-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span>Notification Center</span>
              {unreadCount > 0 && (
                <button type="button" className="link" style={{ fontSize: 12 }} onClick={markAllRead}>
                  <CheckCheck size={14} style={{ verticalAlign: 'middle' }} /> Mark all read
                </button>
              )}
            </div>

            <div style={{ padding: '6px 12px', display: 'flex', gap: 6, overflowX: 'auto', borderBottom: '1px solid var(--border-slate)' }}>
              {[
                ['', 'All'],
                ['STOCK_MOVEMENT', 'Stock'],
                ['LOW_STOCK', 'Alerts'],
                ['EPILA_QUEUE', 'E-Pila'],
                ['ANNOUNCEMENT', 'MHO'],
              ].map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  className={`chip ${filterCat === val ? 'on' : ''}`}
                  style={{ padding: '4px 10px', fontSize: 11.5 }}
                  onClick={() => setFilterCat(val)}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div style={{ maxHeight: 340, overflowY: 'auto' }}>
              {items.length === 0 && <div className="dropdown-empty">You&apos;re all caught up.</div>}
              {items.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  className={`dropdown-item ${n.is_read ? 'read' : ''}`}
                  onClick={() => clickItem(n)}
                >
                  <span>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <b>{n.title}</b>
                      {!n.is_read && <span className="status-pill crit" style={{ padding: '1px 6px', fontSize: 10 }}>NEW</span>}
                    </div>
                    <small style={{ display: 'block', marginTop: 2 }}>{n.body}</small>
                    <small className="muted" style={{ fontSize: 11 }}>
                      {categoryLabel(String(n.category))} • {fmtDate(n.created_at)}
                    </small>
                  </span>
                </button>
              ))}
            </div>
            {settingsRoute && (
              <button
                type="button"
                className="dropdown-foot"
                onClick={() => {
                  setOpen(false)
                  onNavigate(settingsRoute)
                }}
              >
                <Settings size={14} /> Notification settings
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
