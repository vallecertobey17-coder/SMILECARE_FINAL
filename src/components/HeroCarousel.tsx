import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react'
import type { Announcement, Service } from '../lib/types'
import { fmtDate } from '../lib/utils'

interface SlideItem {
  id: string
  badge: string
  title: string
  description: string
  imageUrl: string
  ctaLabel: string
  ctaRoute: string
}

const DEFAULT_SLIDES: SlideItem[] = [
  {
    id: 'default-botika',
    badge: 'Taytay Rolling Botika',
    title: 'Primary Healthcare & Free Essential Medicines in Your Barangay',
    description:
      'Operated by the Municipal Health Office of Taytay under "Serbisyong May Ngiti!" — check live stops, medicine stock, and join E-Pila.',
    imageUrl: '/images/rolling-botika-outreach.webp',
    ctaLabel: 'View Schedule & Map',
    ctaRoute: 'my-schedule',
  },
  {
    id: 'default-consult',
    badge: 'Primary Care Consultations',
    title: 'Free Blood Pressure, Blood Sugar & Physician Check-Ups',
    description: 'Pre-book a 30-minute consultation slot and keep your vital signs and medical assessments safe in one digital record.',
    imageUrl: '/images/community-consultation.webp',
    ctaLabel: 'Book Consultation',
    ctaRoute: 'my-booking',
  },
  {
    id: 'default-vacc',
    badge: 'Community Immunization',
    title: 'Flu, Pneumococcal & Maternal Vaccinations Closer to Home',
    description: 'Track completed doses and upcoming immunization reminders across Taytay Barangay Health Stations.',
    imageUrl: '/images/vaccination-drive.webp',
    ctaLabel: 'View Health History',
    ctaRoute: 'my-history',
  },
]

export function HeroCarousel({
  announcements,
  schedules,
  onNavigate,
}: {
  announcements: Announcement[]
  schedules: Service[]
  onNavigate: (route: string) => void
}) {
  const slides = useMemo<SlideItem[]>(() => {
    const pinned = announcements
      .filter((a) => a.isPinned)
      .slice(0, 3)
      .map((a, idx) => ({
        id: `ann-${a.id}`,
        badge: a.barangay ? `MHO • Brgy. ${a.barangay}` : `MHO ${a.category}`,
        title: a.title,
        description: a.summary || a.body.slice(0, 175),
        imageUrl:
          a.imageUrl ||
          DEFAULT_SLIDES[idx % DEFAULT_SLIDES.length].imageUrl,
        ctaLabel: a.ctaLabel || 'Read Advisory',
        ctaRoute: a.ctaRoute || 'my-announcements',
      }))

    const upcoming = schedules
      .filter((s) => s.status === 'ONGOING' || s.status === 'SCHEDULED')
      .slice(0, 2)
      .map((s) => ({
        id: `sched-${s.id}`,
        badge: s.status === 'ONGOING' ? `Live Today • Brgy. ${s.barangay}` : `Upcoming • ${fmtDate(s.date)}`,
        title: `${s.name} at ${s.location}`,
        description: `Operating ${s.start} – ${s.end} in Barangay ${s.barangay || 'Taytay'}. ${Math.max(0, s.capacity - s.booked)} slots remaining.`,
        imageUrl:
          /vaccin/i.test(s.name)
            ? '/images/vaccination-drive.webp'
            : /consult|sugar|bp|vital/i.test(s.name)
              ? '/images/community-consultation.webp'
              : '/images/rolling-botika-outreach.webp',
        ctaLabel: 'Join E-Pila / Book',
        ctaRoute: 'my-booking',
      }))

    const combined = [...pinned, ...upcoming]
    return combined.length > 0 ? combined.slice(0, 4) : DEFAULT_SLIDES
  }, [announcements, schedules])

  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [hoverPaused, setHoverPaused] = useState(false)
  const touchStartX = useRef<number | null>(null)

  const count = slides.length
  const safeIdx = index % count
  const current = slides[safeIdx]

  const next = useCallback(() => setIndex((i) => (i + 1) % count), [count])
  const prev = useCallback(() => setIndex((i) => (i - 1 + count) % count), [count])

  useEffect(() => {
    if (paused || hoverPaused || count <= 1) return
    const timer = setInterval(next, 6000)
    return () => clearInterval(timer)
  }, [paused, hoverPaused, count, next])

  return (
    <section
      className="hero-carousel"
      aria-roledescription="carousel"
      aria-label="Taytay Rolling Botika Featured Announcements"
      tabIndex={0}
      onMouseEnter={() => setHoverPaused(true)}
      onMouseLeave={() => setHoverPaused(false)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault()
          prev()
        } else if (e.key === 'ArrowRight') {
          e.preventDefault()
          next()
        }
      }}
      onTouchStart={(e) => {
        touchStartX.current = e.touches[0]?.clientX ?? null
      }}
      onTouchEnd={(e) => {
        if (touchStartX.current === null) return
        const dx = (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current
        if (dx > 45) prev()
        else if (dx < -45) next()
        touchStartX.current = null
      }}
    >
      <img
        key={current.imageUrl}
        src={current.imageUrl}
        alt={current.title}
        width={1280}
        height={714}
        loading="eager"
        className="hero-slide-img"
      />
      <div className="hero-scrim" />

      <div className="hero-slide-content">
        <span className="hero-badge">{current.badge}</span>
        <h2>{current.title}</h2>
        <p>{current.description}</p>
        <div style={{ marginTop: 6 }}>
          <button
            className="btn"
            style={{ background: '#FFFFFF', color: '#0F4C81', fontWeight: 700 }}
            onClick={() => onNavigate(current.ctaRoute)}
          >
            {current.ctaLabel} <ChevronRight size={18} />
          </button>
        </div>
      </div>

      <div className="hero-controls">
        <div className="hero-dots" role="tablist" aria-label="Slide navigation">
          {slides.map((s, idx) => (
            <button
              key={s.id}
              role="tab"
              aria-selected={idx === safeIdx}
              aria-label={`Slide ${idx + 1}: ${s.title}`}
              className={`hero-dot ${idx === safeIdx ? 'active' : ''}`}
              onClick={() => setIndex(idx)}
            />
          ))}
        </div>

        <div className="hero-nav-btns">
          <button
            type="button"
            className="hero-ctrl-btn"
            aria-label={paused ? 'Play slideshow' : 'Pause slideshow'}
            onClick={() => setPaused((p) => !p)}
          >
            {paused ? <Play size={16} /> : <Pause size={16} />}
          </button>
          <button type="button" className="hero-ctrl-btn" aria-label="Previous slide" onClick={prev}>
            <ChevronLeft size={18} />
          </button>
          <button type="button" className="hero-ctrl-btn" aria-label="Next slide" onClick={next}>
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
    </section>
  )
}
