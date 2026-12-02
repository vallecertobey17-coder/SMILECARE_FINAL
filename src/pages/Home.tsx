import { useState } from 'react'
import {
  CalendarCheck,
  Check,
  ChevronRight,
  HelpCircle,
  History,
  MessageSquareText,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react'
import { MUNICIPALITY, NON_DIAGNOSTIC_DISCLAIMER, PROGRAM_SLOGAN, PROJECT, SERVED_POPULATION } from '../config'
import { BrandLogo } from '../components/BrandMark'

function Brand({ small }: { small?: boolean }) {
  return (
    <div className={`lp-brand ${small ? 'sm' : ''}`}>
      <BrandLogo size={small ? 52 : 60} tagline="Taytay Health, Closer to You" />
    </div>
  )
}

const FEATURES = [
  {
    icon: Truck,
    title: 'Rolling Botika Outreach',
    text: 'Track live barangay deployments, operating hours, and real-time FEFO medicine availability across Taytay.',
    image: '/images/rolling-botika-outreach.webp',
  },
  {
    icon: CalendarCheck,
    title: 'Pre-Booking & Live E-Pila',
    text: 'Reserve primary-care consultation slots and monitor your digital queue number with priority lanes for Seniors, PWDs, and Pregnant residents.',
    image: '/images/community-consultation.webp',
  },
  {
    icon: History,
    title: 'Primary Care & Immunization Records',
    text: 'Access consultations, vital signs, blood sugar screenings, vaccinations, and dispensed medicine history in one secure record.',
    image: '/images/vaccination-drive.webp',
  },
  {
    icon: MessageSquareText,
    title: 'Smile Health Assistant',
    text: 'Ask questions anytime in Filipino or English about Rolling Botika schedules, preparation, and general non-diagnostic wellness.',
    image: '/images/pharmacy-fefo-dispensing.webp',
  },
]

const STEPS = [
  { title: 'Register & verify your Taytay residency', text: 'Submit your Taytay barangay address and one government ID or barangay certificate.' },
  { title: 'Check live barangay schedules & stock', text: 'See active Rolling Botika stops, weather advisories, and available essential medicines.' },
  { title: 'Present your QR Health ID Pass', text: 'Join E-Pila digitally and scan your high-contrast QR pass at the Rolling Botika counter.' },
]

export default function Home({ onLogin }: { onLogin: (mode: 'login' | 'register') => void }) {
  const [help, setHelp] = useState(false)
  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  return (
    <div className="lp">
      <header className="lp-nav">
        <Brand />
        <nav>
          <button type="button" onClick={() => scrollTo('lp-services')}>
            Services
          </button>
          <button type="button" onClick={() => scrollTo('lp-how')}>
            How it works
          </button>
          <button type="button" className="lp-signin-btn" onClick={() => onLogin('login')}>
            Sign in
          </button>
          <button type="button" className="lp-btn" onClick={() => onLogin('register')}>
            Register as Resident
          </button>
        </nav>
      </header>

      <section className="lp-hero">
        <div className="lp-hero-copy">
          <span className="lp-pill">
            {PROJECT.operator} • &ldquo;{PROGRAM_SLOGAN}&rdquo;
          </span>
          <h1 style={{ fontSize: 'clamp(36px, 5vw, 62px)', lineHeight: 1.08 }}>
            Kalusugan na <span>abot-kamay.</span>
          </h1>
          <p>
            Official mobile healthcare, immunization, and FEFO-verified pharmacy platform for the Rolling Botika services of{' '}
            {MUNICIPALITY}, Rizal — serving ~{SERVED_POPULATION} residents.
          </p>
          <div className="lp-cta">
            <button type="button" className="lp-btn lg" onClick={() => onLogin('login')}>
              <ChevronRight size={22} /> Sign In to SMILECare
            </button>
            <button type="button" className="lp-btn-outline lg" onClick={() => onLogin('register')}>
              <CalendarCheck size={22} /> Register as Resident
            </button>
          </div>
          <div className="lp-trust">
            <span>
              <ShieldCheck size={20} /> RA 10173 &amp; RA 11223 Compliant
            </span>
            <span>
              <Check size={20} /> Free for Verified Taytayeños
            </span>
          </div>
        </div>

        <div className="lp-visual">
          <img
            src="/images/rolling-botika-outreach.webp"
            alt="Taytay Rolling Botika mobile pharmacy serving barangay residents"
            width={1280}
            height={714}
            style={{
              width: '100%',
              maxWidth: 560,
              height: 'auto',
              borderRadius: 24,
              boxShadow: '0 22px 48px rgba(15, 76, 129, 0.22)',
              border: '4px solid #FFFFFF',
            }}
          />
        </div>
      </section>

      <section className="lp-stats">
        <div>
          <b>{SERVED_POPULATION}</b>
          <span>Taytayeños in MHO catchment</span>
        </div>
        <div>
          <b>5</b>
          <span>Barangays served by Rolling Botika</span>
        </div>
        <div>
          <b>FEFO</b>
          <span>WHO/FDA batch-verified dispensing</span>
        </div>
        <div>
          <b>Offline-First</b>
          <span>Installable PWA for field vans</span>
        </div>
      </section>

      <section className="lp-section" id="lp-services">
        <span className="lp-pill">Integrated Municipal Healthcare</span>
        <h2 style={{ fontSize: 'clamp(28px, 3.6vw, 44px)' }}>Primary Care &amp; Pharmacy That Moves With You</h2>
        <p className="lp-sub">
          Connecting Taytay residents and Municipal Health Office personnel in one secure, offline-capable platform.
        </p>
        <div className="lp-cards">
          {FEATURES.map(({ icon: I, title, text, image }) => (
            <div key={title} className="lp-card" style={{ overflow: 'hidden' }}>
              <img
                src={image}
                alt={title}
                width={640}
                height={357}
                loading="lazy"
                style={{ width: '100%', height: 150, objectFit: 'cover', borderRadius: 12, marginBottom: 12 }}
              />
              <i>
                <I size={22} />
              </i>
              <h3>{title}</h3>
              <p>{text}</p>
              <button type="button" onClick={() => onLogin('login')}>
                Sign in to access <ChevronRight size={18} />
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="lp-steps" id="lp-how">
        <div>
          <span className="lp-pill dark">Simple &amp; Verified</span>
          <h2>Community healthcare in three easy steps.</h2>
        </div>
        <ol>
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <em>{String(i + 1).padStart(2, '0')}</em>
              <span>
                <b>{s.title}</b>
                <small>{s.text}</small>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section className="lp-section lp-about">
        <span className="lp-pill">Official System Scope</span>
        <h2 className="lp-title-sm">{PROJECT.title}</h2>
        <p className="lp-sub">
          Operated by the {PROJECT.operator} under <em>&ldquo;{PROGRAM_SLOGAN}&rdquo;</em>: free primary-care consultations, rapid blood
          sugar screenings, blood pressure &amp; vision assessments, community vaccinations, and FEFO-verified medicine distribution.
        </p>
        <div className="lp-team">
          {PROJECT.team.map((m) => (
            <span key={m.name}>
              <b>{m.name}</b>
              <small>{m.role}</small>
            </span>
          ))}
        </div>
      </section>

      <footer className="lp-foot">
        <Brand small />
        <p>{PROGRAM_SLOGAN} — Municipal Health Office of {MUNICIPALITY}, Rizal.</p>
        <p style={{ maxWidth: 780, margin: '8px auto', fontSize: 12, opacity: 0.85 }}>{NON_DIAGNOSTIC_DISCLAIMER}</p>
        <small>© {new Date().getFullYear()} Municipality of {MUNICIPALITY}, Rizal</small>
      </footer>

      <button type="button" className="lp-help" onClick={() => setHelp(true)} aria-label="Help">
        <HelpCircle size={26} />
      </button>

      {help && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setHelp(false)}>
          <div className="lp-help-card" role="dialog" aria-modal="true" aria-label="Need help?">
            <button type="button" className="icon-btn" onClick={() => setHelp(false)} aria-label="Close">
              <X size={20} />
            </button>
            <h3>Municipal Health Office Support</h3>
            <p>Reach the Taytay MHO SMILECare support desk:</p>
            <ul>
              <li>
                <b>Phone</b> {PROJECT.supportPhone}
              </li>
              <li>
                <b>Email</b> {PROJECT.supportEmail}
              </li>
              <li>
                <b>Hours</b> {PROJECT.supportHours}
              </li>
              <li>
                <b>Address</b> {PROJECT.supportAddress}
              </li>
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}
