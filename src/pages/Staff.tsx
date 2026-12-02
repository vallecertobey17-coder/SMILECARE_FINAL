import { useState } from 'react'
import { Check, LifeBuoy, ShieldCheck, Users } from 'lucide-react'
import { useStore } from '../lib/store'
import { STAFF_ROLES, type Staff } from '../lib/types'
import { mapDisplayToAuthoritativeRole, normEmail, ROLE_ACCESS, type Session } from '../lib/auth'
import { Icon } from '../components/Icon'
import { Badge, Confirm, Empty, Field, Modal, PageHead, RowMenu, StatCard, useToast } from '../components/ui'
import { fmtDate } from '../lib/utils'

type Draft = Omit<Staff, 'id'> & { password?: string }
const LABELS: Record<string, string> = {
  dashboard: 'Dashboard',
  residents: 'Residents Masterlist',
  inventory: 'Medicine Inventory',
  dispensing: 'FEFO Dispensing',
  services: 'Health Services & Appointments',
  consultations: 'Consultations',
  vaccinations: 'Vaccinations',
  botika: 'Rolling Botika & E-Pila',
  announcements: 'Announcements',
  analytics: 'Analytics & Reports',
  staff: 'Staff & Roles',
  'sync-conflicts': 'Sync Conflicts',
  backup: 'Backup & Recovery',
}

export default function StaffPage({ session }: { session: Session }) {
  const { data, add, update, readOnly } = useStore()
  const toast = useToast()
  const [editing, setEditing] = useState<{ id?: string; draft: Draft } | null>(null)
  const [deactivating, setDeactivating] = useState<Staff | null>(null)
  const [err, setErr] = useState('')
  const admins = data.staff.filter((s) => s.role === 'Administrator' && s.active)
  const support = [...data.support].sort((a, b) => b.createdAt.localeCompare(a.createdAt))

  async function save() {
    if (!editing) return
    const d = { ...editing.draft, name: editing.draft.name.trim(), email: normEmail(editing.draft.email) }
    if (!d.name || !/^\S+@\S+\.\S+$/.test(d.email)) return setErr('Enter a full name and a valid email address.')
    if (!editing.id && (!d.password || d.password.length < 8)) {
      return setErr('Assign an initial password of at least 8 characters.')
    }
    const cur = data.staff.find((s) => s.id === editing.id)
    if (cur?.role === 'Administrator' && (d.role !== 'Administrator' || !d.active) && admins.length <= 1) {
      return setErr('Keep at least one active Administrator.')
    }
    try {
      if (editing.id) await update('staff', editing.id, d)
      else await add('staff', d)
      toast(editing.id ? 'Staff member updated' : `${d.name} provisioned on MHO staff roster.`)
      setEditing(null)
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Unable to save staff account')
    }
  }

  const set = (k: keyof Draft, v: string | boolean) =>
    setEditing((e) => (e ? { ...e, draft: { ...e.draft, [k]: v } } : e))

  return (
    <div className="page">
      <PageHead
        title="MHO Staff & Role-Based Access Control"
        subtitle="Provision Municipal Health Office personnel, assign authoritative roles, and manage Resident IT support."
        actions={
          !readOnly && (
            <button
              className="btn btn-primary"
              onClick={() => {
                setErr('')
                setEditing({
                  draft: { name: '', email: '', role: 'Municipal Health Doctor', title: '', active: true, password: '' },
                })
              }}
            >
              <Icon name="add" /> Provision Staff Account
            </button>
          )
        }
      />

      <div className="stats stats-3">
        <StatCard
          icon={<Users size={24} />}
          label="Active MHO Staff"
          value={data.staff.filter((s) => s.active).length}
          note={`${data.staff.length} on roster`}
        />
        <StatCard icon={<ShieldCheck size={24} />} label="Administrators" value={admins.length} note="Full RBAC authority" />
        <StatCard
          icon={<LifeBuoy size={24} />}
          label="Open Support Tickets"
          value={data.support.filter((s) => s.status === 'OPEN').length}
          note="Resident IT inquiries"
        />
      </div>

      <section className="table-card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Name &amp; Title</th>
                <th>Email</th>
                <th>Authoritative Role</th>
                <th>Status</th>
                <th className="right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.staff.map((s) => (
                <tr key={s.id}>
                  <td>
                    <div>
                      <b>{s.name}</b>
                      {s.title && <div className="muted small">{s.title}</div>}
                    </div>
                  </td>
                  <td>{s.email}</td>
                  <td>
                    <span className="badge badge-blue">{s.role}</span>
                  </td>
                  <td>
                    <Badge status={s.active ? 'ACTIVE' : 'INACTIVE'} />
                  </td>
                  <td className="right">
                    {!readOnly && (
                      <RowMenu
                        label={`Actions for ${s.name}`}
                        items={[
                          {
                            label: 'Edit Role / Title',
                            onClick: () => {
                              setErr('')
                              setEditing({ id: s.id, draft: { ...s } })
                            },
                          },
                          {
                            label: s.active ? 'Revoke Access' : 'Restore Access',
                            onClick: () =>
                              s.active && s.role === 'Administrator' && admins.length <= 1
                                ? toast('Keep at least one active Administrator', 'err')
                                : s.active
                                  ? setDeactivating(s)
                                  : update('staff', s.id, { active: true }).then(() => toast('Access restored')),
                            danger: s.active,
                            hidden: normEmail(s.email) === session.email,
                          },
                        ]}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.staff.length === 0 && <Empty text="No staff records loaded." />}
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h3>Strict 5-Role MHO Permission Matrix</h3>
        </div>
        <div className="table-wrap">
          <table className="table perm-table">
            <thead>
              <tr>
                <th>Module</th>
                {STAFF_ROLES.map((r) => (
                  <th key={r}>{r}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Object.keys(LABELS).map((p) => (
                <tr key={p}>
                  <td>
                    <b>{LABELS[p]}</b>
                  </td>
                  {STAFF_ROLES.map((r) => {
                    const authRole = mapDisplayToAuthoritativeRole(r)
                    const has = (ROLE_ACCESS[authRole] as string[]).includes(p)
                    return <td key={r}>{has ? <Check size={18} className="ok-ic" /> : <span className="muted">—</span>}</td>
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h3>
            <LifeBuoy size={18} /> Resident IT Support Requests
          </h3>
        </div>
        {support.length === 0 && <p className="muted small">No support requests pending.</p>}
        {support.map((s) => (
          <div key={s.id} className="req">
            <span className="grow">
              <b>{s.name}</b>{' '}
              <span className="muted small">
                {s.email} • {fmtDate(s.createdAt)}
              </span>
              <small>{s.message}</small>
            </span>
            <Badge status={s.status === 'OPEN' ? 'PENDING' : 'COMPLETED'} />
            {!readOnly && s.status === 'OPEN' && (
              <button
                className="btn btn-outline sm"
                onClick={() => update('support', s.id, { status: 'RESOLVED' }).then(() => toast('Support ticket resolved'))}
              >
                Resolve
              </button>
            )}
          </div>
        ))}
      </section>

      <Modal
        open={!!editing}
        title={editing?.id ? 'Edit MHO Staff Account' : 'Provision MHO Staff Account'}
        subtitle="Staff accounts are exclusively created and managed by an Administrator (bcrypt cost ≥ 12)"
        onClose={() => setEditing(null)}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button className="btn btn-primary" onClick={save}>
              Save Staff Account
            </button>
          </>
        }
      >
        {editing && (
          <div className="form-grid">
            <Field label="Full Name">
              <input value={editing.draft.name} onChange={(e) => set('name', e.target.value)} />
            </Field>
            <Field label="Official Email">
              <input type="email" value={editing.draft.email} onChange={(e) => set('email', e.target.value)} disabled={!!editing.id} />
            </Field>
            <Field label="Authoritative Role">
              <select value={editing.draft.role} onChange={(e) => set('role', e.target.value)}>
                {STAFF_ROLES.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </Field>
            <Field label="Title / Unit Assignment">
              <input
                value={editing.draft.title ?? ''}
                onChange={(e) => set('title', e.target.value)}
                placeholder="e.g. Rolling Botika • San Juan"
              />
            </Field>
            {!editing.id && (
              <div className="span-2">
                <Field label="Initial Password (min 8 chars)">
                  <input
                    type="password"
                    value={editing.draft.password ?? ''}
                    onChange={(e) => set('password', e.target.value)}
                    placeholder="Minimum 8 characters"
                  />
                </Field>
              </div>
            )}
            <label className="check span-2">
              <input type="checkbox" checked={editing.draft.active} onChange={(e) => set('active', e.target.checked)} /> Active
              account (revoking immediately blocks sign-in and offline sync)
            </label>
            {err && <div className="alert alert-err span-2">{err}</div>}
          </div>
        )}
      </Modal>

      <Confirm
        open={!!deactivating}
        title="Revoke staff access?"
        text={`${deactivating?.name} will immediately lose login and offline sync privileges across all SMILECare devices.`}
        confirmLabel="Revoke Access"
        onClose={() => setDeactivating(null)}
        onConfirm={async () => {
          if (!deactivating) return
          try {
            await update('staff', deactivating.id, { active: false })
            toast('Staff access revoked and active refresh tokens invalidated')
          } catch (e: unknown) {
            toast(e instanceof Error ? e.message : 'Unable to revoke access', 'err')
          }
        }}
      />
    </div>
  )
}
