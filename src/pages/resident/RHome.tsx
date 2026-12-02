import { useMemo, useState } from 'react'
import { Calendar, FileText, HeartPulse } from 'lucide-react'
import { useStore } from '../../lib/store'
import { useResident } from './context'
import { Icon } from '../../components/Icon'
import { HeroCarousel } from '../../components/HeroCarousel'
import { SunlightQrModal } from '../../components/SunlightQrModal'
import { isoDate } from '../../lib/utils'
import { residentHistory } from '../../lib/domain'
import { VerificationBanner } from './shared'

export function filipinoGreeting(d = new Date()) {
  const h = d.getHours()
  return h < 12 ? 'Magandang Umaga' : h < 18 ? 'Magandang Hapon' : 'Magandang Gabi'
}

export default function RHome() {
  const { data } = useStore()
  const { resident, go } = useResident()
  const [sunlightQrOpen, setSunlightQrOpen] = useState(false)
  const today = isoDate()
  const first = resident.name.split(' ')[0]

  const nextVisit = useMemo(() => {
    const upcoming = data.services
      .filter((s) => s.date >= today && s.status !== 'CANCELLED' && s.status !== 'COMPLETED')
      .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
    return upcoming.find((s) => s.barangay === resident.barangay) ?? upcoming[0]
  }, [data.services, today, resident.barangay])

  const nextAppt = useMemo(
    () =>
      data.appointments
        .filter((a) => a.residentId === resident.id && a.date >= today && (a.status === 'CONFIRMED' || a.status === 'PENDING'))
        .sort((a, b) => a.date.localeCompare(b.date))[0],
    [data.appointments, resident.id, today]
  )
  const history = useMemo(() => residentHistory(data, resident), [data, resident])
  const lastBp = data.consultations
    .filter((c) => (c.residentId === resident.id || c.residentName === resident.name) && c.bp)
    .sort((a, b) => b.date.localeCompare(a.date))[0]
  const lastSugar = data.consultations
    .filter((c) => (c.residentId === resident.id || c.residentName === resident.name) && c.bloodSugar)
    .sort((a, b) => b.date.localeCompare(a.date))[0]

  const reminder = (() => {
    const bp = lastBp?.bp?.split('/').map(Number)
    if (bp && (bp[0] >= 130 || bp[1] >= 85))
      return {
        title: 'Time to recheck your BP',
        text: `Last reading: ${lastBp!.bp} mmHg.`,
      }
    if (lastSugar && (lastSugar.bloodSugar ?? 0) >= 100)
      return {
        title: 'Monitor your blood sugar',
        text: `Last result: ${lastSugar.bloodSugar} mg/dL.`,
      }
    return {
      title: 'Due for a wellness check?',
      text: 'Book a free visit at the next Rolling Botika stop.',
    }
  })()

  const d = new Date()
  const apptDate = nextAppt ? new Date(nextAppt.date + 'T00:00:00') : null

  return (
    <div className="page rpage">
      <div className="page-head">
        <div>
          <div className="greet-sub">
            {filipinoGreeting(d)} • {d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
          </div>
          <h1 className="greet-title">Hey, {first} 👋</h1>
          <p>Brgy. {resident.barangay}</p>
        </div>
      </div>

      <HeroCarousel announcements={data.announcements} schedules={data.services} onNavigate={go} />

      <div className="stat-strip">
        <div>
          <i>
            <Calendar size={18} />
          </i>
          <div>
            <small>Next visit</small>
            <b>
              {nextAppt || nextVisit
                ? new Date((nextAppt?.date ?? nextVisit!.date) + 'T00:00:00').toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                  })
                : 'None'}
            </b>
          </div>
        </div>
        <div>
          <i>
            <FileText size={18} />
          </i>
          <div>
            <small>Records</small>
            <b>{history.length} total</b>
          </div>
        </div>
        <div>
          <i>
            <HeartPulse size={18} />
          </i>
          <div>
            <small>Last BP</small>
            <b>{lastBp?.bp ? `${lastBp.bp}` : '—'}</b>
          </div>
        </div>
      </div>

      <VerificationBanner />

      <div className="rhome-grid">
        <section className="rh-appt">
          <h3 className="sec-title">Next appointment</h3>
          {nextAppt && apptDate ? (
            <button className="appt-card" onClick={() => go('my-booking')}>
              <span className="date-tile">
                <b>{apptDate.getDate()}</b>
                <small>{apptDate.toLocaleDateString('en-US', { month: 'short' }).toUpperCase()}</small>
              </span>
              <span className="grow appt-main">
                <span className={`pill pill-${nextAppt.status === 'CONFIRMED' ? 'ok' : 'wait'}`}>{nextAppt.status}</span>
                <b>{nextAppt.serviceName ?? 'Medicine pickup'}</b>
                {nextAppt.time && (
                  <small>
                    <Icon name="r-clock" /> {nextAppt.time}
                  </small>
                )}
                <small>
                  <Icon name="r-pin" /> {nextAppt.location}
                </small>
              </span>
              <Icon name="r-chev" className="ic-muted" />
            </button>
          ) : (
            <div className="appt-card empty-appt">
              <span className="grow">
                <b>No upcoming visit</b>
                <small className="muted">Reserve a slot ahead of time.</small>
              </span>
              <button className="btn btn-primary sm" onClick={() => go('my-booking')}>
                Book
              </button>
            </div>
          )}
        </section>

        <section className="rh-quick">
          <h3 className="sec-title">Quick actions</h3>
          <div className="quick-grid">
          <button className="quick" onClick={() => go('my-booking')}>
            <span className="quick-ic">
              <Icon name="r-book" />
            </span>
            <span className="grow">Book Visit</span>
            <Icon name="r-chev" className="ic-muted" />
          </button>
          <button className="quick" onClick={() => go('my-booking')}>
            <span className="quick-ic">
              <Icon name="r-epila" />
            </span>
            <span className="grow">Join E-Pila</span>
            <Icon name="r-chev" className="ic-muted" />
          </button>
          <button className="quick" onClick={() => setSunlightQrOpen(true)}>
            <span className="quick-ic">
              <Icon name="r-qr" />
            </span>
            <span className="grow">Show QR ID Pass</span>
            <Icon name="r-chev" className="ic-muted" />
          </button>
          <button className="quick" onClick={() => go('ask-smile')}>
            <span className="quick-ic">
              <Icon name="r-chat" />
            </span>
            <span className="grow">Smile Assistant</span>
            <Icon name="r-chev" className="ic-muted" />
          </button>
          </div>
        </section>

        <section className="rh-activity">
          <div className="sec-head">
            <h3 className="sec-title">Recent health activity</h3>
            <button className="link small" onClick={() => go('my-history')}>
              See history
            </button>
          </div>
          <div className="activity">
            {history.slice(0, 3).map((h) => (
              <div key={h.id} className="activity-item">
                <span className="quick-ic">
                  <Icon name={h.kind === 'medicine' ? 'r-med' : h.kind === 'consultation' ? 'r-heart' : 'r-book'} />
                </span>
                <span className="grow">
                  <span className="tag">{h.kind === 'medicine' ? 'MEDICINE DISPENSED' : h.kind.toUpperCase()}</span>
                  <b>
                    {h.title}
                    {h.kind === 'medicine' && h.detail ? ` • ${h.detail}` : ''}
                  </b>
                  <small className="muted">
                    {new Date(h.date).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })} • {h.where}
                  </small>
                </span>
              </div>
            ))}
            {history.length === 0 && <p className="muted pad">Your consultations, medicines and vaccinations will appear here.</p>}
          </div>
        </section>

        <section className="rh-remind">
          <h3 className="sec-title">Health reminder</h3>
          <div className="reminder">
            <h3>{reminder.title}</h3>
            <p>{reminder.text}</p>
            <button className="btn btn-white" onClick={() => go('my-booking')}>
              Schedule a Check
            </button>
          </div>
        </section>
      </div>

      <SunlightQrModal
        open={sunlightQrOpen}
        onClose={() => setSunlightQrOpen(false)}
        residentName={resident.name}
        healthId={resident.healthId}
        signedQrPayload={resident.signedQrPayload}
        barangay={resident.barangay}
        verified={resident.status === 'APPROVED'}
      />
    </div>
  )
}
