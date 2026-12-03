import { useState } from 'react'
import {
  Activity,
  CalendarCheck,
  Check,
  ChevronRight,
  HelpCircle,
  HeartPulse,
  History,
  MessageSquareText,
  Pill,
  QrCode,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react'
import { MUNICIPALITY, PROJECT } from '../config'
import { BrandLogo, BrandMark } from '../components/BrandMark'
import { Mascot } from '../components/Mascot'

const FEATURES = [
  {
    icon: Truck,
    title: 'Rolling Botika',
    text: 'Check live barangay stops and available free medicines.',
    dark: true,
  },
  {
    icon: CalendarCheck,
    title: 'Smart E-Pila',
    text: 'Reserve a visit and track your queue number from home.',
    dark: false,
  },
  {
    icon: History,
    title: 'Health Records',
    text: 'Keep check-ups, vitals, vaccines, and prescriptions together.',
    dark: false,
  },
  {
    icon: MessageSquareText,
    title: 'Smile Assistant',
    text: 'Quick answers on schedules and health services anytime.',
    dark: false,
  },
]

const STEPS = [
  { num: '01', title: 'Create your account', text: 'Verify once with your Taytay barangay and valid ID.' },
  { num: '02', title: 'Book or join E-Pila', text: 'Pick an active health station or Rolling Botika stop.' },
  { num: '03', title: 'Scan your QR Pass', text: 'Show your digital Health ID for fast, paperless care.' },
]

export default function Home({ onLogin }: { onLogin: (mode: 'login' | 'register') => void }) {
  const [helpOpen, setHelpOpen] = useState(false)
  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  return (
    <div className="uikit-lp">
      <header className="uikit-nav">
        <BrandLogo size={48} tagline="Taytay Health, Closer to You" />
        <nav className="uikit-nav-links">
          <button type="button" className="btn btn-ghost sm uikit-nav-hide-sm" onClick={() => scrollTo('meet-smile')}>
            Meet SMILE
          </button>
          <button type="button" className="btn btn-ghost sm uikit-nav-hide-sm" onClick={() => scrollTo('uikit-features')}>
            Services
          </button>
          <button type="button" className="btn btn-ghost sm uikit-nav-hide-sm" onClick={() => scrollTo('uikit-steps')}>
            How it works
          </button>
          <button type="button" className="btn btn-outline sm" onClick={() => onLogin('login')}>
            Sign in
          </button>
          <button type="button" className="btn btn-primary sm" onClick={() => onLogin('register')}>
            Get started
          </button>
        </nav>
      </header>

      <section className="uikit-hero">
        <div>
          <span className="uikit-pill">
            <Activity size={15} /> Municipality of {MUNICIPALITY}, Rizal
          </span>
          <h1>
            Kalusugan na <span>abot-kamay.</span>
          </h1>
          <p className="uikit-hero-sub">
            Book consultations, join the live E-Pila queue, and check Rolling Botika medicines right from your phone.
          </p>
          <div className="btn-row" style={{ gap: 12 }}>
            <button type="button" className="btn btn-primary" style={{ padding: '0 24px' }} onClick={() => onLogin('login')}>
              Sign in <ChevronRight size={18} />
            </button>
            <button type="button" className="btn btn-outline" style={{ padding: '0 22px' }} onClick={() => onLogin('register')}>
              Create account
            </button>
          </div>
          <div className="btn-row" style={{ marginTop: 22, gap: 16 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5, color: 'var(--ink-3)', fontWeight: 500 }}>
              <ShieldCheck size={17} color="var(--blue-600)" /> Private health records
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5, color: 'var(--ink-3)', fontWeight: 500 }}>
              <Check size={17} color="var(--blue-600)" /> Free for Taytay residents
            </span>
          </div>
        </div>

        {/* Clean Interactive UI-Kit Mobile Card Preview (Zero AI Images) */}
        <div className="uikit-showcase" aria-label="SMILECare Mobile App Preview">
          <div className="lp-mascot">
            <span className="lp-mascot-bubble">
              Hi! I&apos;m <b>SMILE</b>, your Rolling Botika buddy.
            </span>
            <Mascot pose="wave" height={190} />
          </div>
          <div className="uikit-phone-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <BrandMark size={38} />
                <div>
                  <small style={{ display: 'block', fontSize: 11.5, color: 'var(--muted)' }}>Magandang umaga</small>
                  <b style={{ fontSize: 16, color: 'var(--navy-900)' }}>Maria Santos</b>
                </div>
              </div>
              <span className="status-pill good">Verified ID</span>
            </div>

            <div className="uikit-dark-widget">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <small>LIVE E-PILA TICKET</small>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '3px 10px',
                    borderRadius: 999,
                    background: 'rgba(255,255,255,0.18)',
                    color: '#FFFFFF',
                  }}
                >
                  Brgy. San Juan
                </span>
              </div>
              <strong>A-027</strong>
              <div className="uikit-prog">
                <span />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, fontSize: 12, color: '#C7DFFD' }}>
                <span>Rolling Botika Van 1</span>
                <span>2 ahead of you</span>
              </div>
            </div>

            <div className="uikit-mini-grid">
              <div className="uikit-mini-card">
                <HeartPulse size={18} color="var(--blue-600)" />
                <small style={{ marginTop: 6 }}>Last BP</small>
                <b>118/76</b>
              </div>
              <div className="uikit-mini-card">
                <Pill size={18} color="var(--blue-600)" />
                <small style={{ marginTop: 6 }}>Medicines</small>
                <b>In Stock</b>
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '12px 16px',
                borderRadius: 18,
                background: 'var(--card)',
                border: '1px solid var(--line)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div className="uikit-ic-box" style={{ width: 38, height: 38, borderRadius: 12 }}>
                  <QrCode size={18} />
                </div>
                <div>
                  <b style={{ display: 'block', fontSize: 13.5 }}>Digital QR Health Pass</b>
                  <small style={{ fontSize: 11.5, color: 'var(--muted)' }}>Ready for instant scan</small>
                </div>
              </div>
              <ChevronRight size={18} color="var(--blue-500)" />
            </div>
          </div>
        </div>
      </section>

      <section className="uikit-kpi-band" aria-label="Service Highlights">
        <div>
          <b>5</b>
          <span>Barangays Served</span>
        </div>
        <div>
          <b>Live</b>
          <span>E-Pila Queue</span>
        </div>
        <div>
          <b>QR ID</b>
          <span>Fast Check-In</span>
        </div>
        <div>
          <b>24/7</b>
          <span>Health Records</span>
        </div>
      </section>

      <section className="uikit-section lp-video" id="meet-smile" aria-labelledby="meet-smile-title">
        <div className="lp-video-head">
          <span className="uikit-pill">Meet SMILE</span>
          <h2 id="meet-smile-title">Your Rolling Botika buddy shows you around</h2>
          <p className="muted">A two-minute tour of SMILECare, narrated by SMILE, with captions.</p>
        </div>
        <div className="lp-video-frame">
          <video controls preload="none" playsInline poster="/video/meet-smile-poster.webp" aria-label="Meet SMILE: a tour of SMILECare">
            <source src="/video/meet-smile.mp4" type="video/mp4" />
            <track kind="captions" src="/video/meet-smile.vtt" srcLang="en" label="English" />
            Your browser can't play this video.
          </video>
        </div>
      </section>

      <section className="uikit-section" id="uikit-features">
        <span className="uikit-pill">Connected Care</span>
        <h2 style={{ fontSize: 'clamp(26px, 3.2vw, 36px)', margin: '12px 0 6px' }}>Everything in one clean app</h2>
        <p className="muted" style={{ margin: 0 }}>
          Simple tools for Taytay residents and Municipal Health Office teams.
        </p>

        <div className="uikit-feat-grid">
          {FEATURES.map(({ icon: IconComp, title, text, dark }) => (
            <div key={title} className={`uikit-feat-card ${dark ? 'dark' : ''}`}>
              <div className="uikit-ic-box">
                <IconComp size={22} />
              </div>
              <h3 style={{ margin: '6px 0 2px', fontSize: 18 }}>{title}</h3>
              <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: dark ? '#C7DFFD' : 'var(--ink-3)' }}>{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="uikit-section" id="uikit-steps">
        <div className="lp-steps-head">
          <div>
            <span className="uikit-pill">Quick Start</span>
            <h2 style={{ fontSize: 'clamp(26px, 3.2vw, 36px)', margin: '12px 0 6px' }}>Three simple steps</h2>
          </div>
          <Mascot pose="explain" height={150} className="lp-steps-mascot" decorative />
        </div>
        <div className="uikit-steps-grid">
          {STEPS.map((s) => (
            <div key={s.num} className="uikit-feat-card">
              <span
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 14,
                  background: 'var(--card-dark-grad)',
                  color: '#FFFFFF',
                  fontWeight: 700,
                  fontSize: 14,
                  display: 'grid',
                  placeItems: 'center',
                }}
              >
                {s.num}
              </span>
              <h3 style={{ margin: '6px 0 2px', fontSize: 18 }}>{s.title}</h3>
              <p style={{ margin: 0, fontSize: 14, color: 'var(--ink-3)', lineHeight: 1.5 }}>{s.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="uikit-cta-banner">
        <Mascot pose="hello" height={150} className="lp-cta-mascot" decorative />
        <div className="lp-cta-text">
          <h2>Ready to get started?</h2>
          <p>Access Taytay Rolling Botika schedules, E-Pila, and your digital QR Health ID.</p>
        </div>
        <div className="btn-row">
          <button
            type="button"
            className="btn"
            style={{ background: '#FFFFFF', color: 'var(--navy-900)', fontWeight: 600 }}
            onClick={() => onLogin('register')}
          >
            Create account
          </button>
          <button
            type="button"
            className="btn"
            style={{ background: 'rgba(255,255,255,0.16)', border: '1px solid rgba(255,255,255,0.32)', color: '#FFFFFF' }}
            onClick={() => onLogin('login')}
          >
            Sign in
          </button>
        </div>
      </section>

      <footer
        style={{
          maxWidth: 1220,
          margin: '0 auto',
          padding: '20px 28px 36px',
          borderTop: '1px solid var(--line)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
          fontSize: 13,
          color: 'var(--muted)',
        }}
      >
        <span>
          © {new Date().getFullYear()} SMILECare • {PROJECT.operator}
        </span>
        <button type="button" className="link small" onClick={() => setHelpOpen(true)}>
          <HelpCircle size={15} /> Need help?
        </button>
      </footer>

      {helpOpen && (
        <div className="lp-help-scrim" onClick={() => setHelpOpen(false)}>
          <div className="lp-help-card" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="lp-help-head">
              <h3>Quick Help</h3>
              <button type="button" aria-label="Close" onClick={() => setHelpOpen(false)}>
                <X size={20} />
              </button>
            </div>
            <ol>
              <li>
                <b>Sign in</b> with your email or username — your role opens automatically.
              </li>
              <li>
                <b>New resident?</b> Tap Create account and upload one valid ID.
              </li>
              <li>
                <b>Support:</b> {PROJECT.supportEmail} • {PROJECT.supportPhone}
              </li>
            </ol>
          </div>
        </div>
      )}
    </div>
  )
}
