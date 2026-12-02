import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react'
import type { Announcement, Service } from '../lib/types'
import { fmtDate } from '../lib/utils'

interface SlideItem {
  id: string
  badge: string
  title: string
  description: string
  ctaLabel: string
  ctaRoute: string
}

const DEFAULT_SLIDES: SlideItem[] = [
  {
    id: 'default-botika',
    badge: 'Rolling Botika',
    title: 'Free Medicines & Check-Ups in Your Barangay',
    description: 'View today’s mobile stops, check stock, and join the live E-Pila queue.',
    ctaLabel: 'View Schedule',
    ctaRoute: 'my-schedule',
  },
  {
    id: 'default-consult',
    badge: 'Primary Care',
    title: 'Book Blood Pressure & Sugar Screenings',
    description: 'Reserve a time slot and keep your vitals in one digital health card.',
    ctaLabel: 'Book Visit',
    ctaRoute: 'my-booking',
  },
  {
    id: 'default-vacc',
    badge: 'Immunization',
    title: 'Community Vaccinations Closer to Home',
    description: 'Track completed doses and upcoming schedules at barangay health stations.',
    ctaLabel: 'Health History',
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
      .slice(0, 2)
      .map((a) => ({
        id: `ann-${a.id}`,
        badge: a.barangay ? `Brgy. ${a.barangay}` : a.category,
        title: a.title,
        description: (a.summary || a.body).slice(0, 110),
        ctaLabel: a.ctaLabel || 'View Update',
        ctaRoute: a.ctaRoute || 'my-announcements',
      }))

    const upcoming = schedules
      .filter((s) => s.status === 'ONGOING' || s.status === 'SCHEDULED')
      .slice(0, 2)
      .map((s) => ({
        id: `sched-${s.id}`,
        badge: s.status === 'ONGOING' ? `Live • Brgy. ${s.barangay}` : fmtDate(s.date),
        title: `${s.name} — ${s.location}`,
        description: `${s.start}–${s.end} • ${Math.max(0, s.capacity - s.booked)} slots open`,
        ctaLabel: 'Join E-Pila',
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
      aria-label="Featured Health Updates"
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
      <div className="hero-slide-content">
        <div className="hero-text">
          <span className="hero-badge">{current.badge}</span>
          <h2>{current.title}</h2>
          <p>{current.description}</p>
        </div>
        <div className="hero-cta">
          <button
            type="button"
            className="btn sm"
            style={{ background: '#FFFFFF', color: 'var(--navy-900)', fontWeight: 600 }}
            onClick={() => onNavigate(current.ctaRoute)}
          >
            {current.ctaLabel} <ChevronRight size={16} />
          </button>
        </div>
      </div>
      <div className="hero-controls">
        <div className="hero-dots" role="tablist" aria-label="Slides">
          {slides.map((s, idx) => (
            <button
              key={s.id}
              role="tab"
              aria-selected={idx === safeIdx}
              aria-label={`Slide ${idx + 1}`}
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
            {paused ? <Play size={15} /> : <Pause size={15} />}
          </button>
          <button type="button" className="hero-ctrl-btn" aria-label="Previous slide" onClick={prev}>
            <ChevronLeft size={17} />
          </button>
          <button type="button" className="hero-ctrl-btn" aria-label="Next slide" onClick={next}>
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
    </section>
  )
}
