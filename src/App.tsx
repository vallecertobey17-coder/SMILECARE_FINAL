import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { BookOpenText, ClipboardPlus, LifeBuoy, Syringe, UserCog } from 'lucide-react'
import { Icon } from './components/Icon'
import { DataProvider, useStore } from './lib/store'
import { ToastProvider } from './components/ui'
import { Layout, type NavItem } from './components/Layout'
import { AccessDenied } from './components/AccessDenied'
import { can, currentSession, logout, REMOTE_SIGNOUT_EVENT, terminateLocalSession, verifyServerSession, type Permission, type Session } from './lib/auth'
import { setRemoteTerminationHandler } from './lib/api'
import { useReadState } from './lib/readState'
import { ResidentContext } from './pages/resident/context'
import Home from './pages/Home'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Residents from './pages/Residents'
import Inventory from './pages/Inventory'
import Services from './pages/Services'
import Dispensing from './pages/Dispensing'
import SmileKnowledge from './pages/SmileKnowledge'
import SupportSync from './pages/SupportSync'
import Consultations from './pages/Consultations'
import Vaccinations from './pages/Vaccinations'
import Botika from './pages/Botika'
import Announcements from './pages/Announcements'
import Analytics from './pages/Analytics'
import StaffPage from './pages/Staff'
import Preferences from './pages/Preferences'
import RHome from './pages/resident/RHome'
import RSchedule from './pages/resident/RSchedule'
import RBooking from './pages/resident/RBooking'
import RHistory from './pages/resident/RHistory'
import RProfile from './pages/resident/RProfile'
import RAnnouncements from './pages/resident/RAnnouncements'
import AskSmile from './pages/resident/AskSmile'
import RHelp from './pages/resident/RHelp'
import RSettings from './pages/resident/RSettings'
import Display from './pages/Display'
import { Splash, endSplash, startSplash } from './components/Splash'
import { InstallPwaBanner } from './components/PwaBanners'
import { AskBubble } from './pages/resident/AskBubble'

const STAFF_NAV: (NavItem & { perm: Permission })[] = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard', short: 'Home', perm: 'dashboard' },
  { id: 'residents', label: 'Residents', icon: 'residents', perm: 'residents' },
  { id: 'inventory', label: 'Medicine Inventory', icon: 'inventory', short: 'Inventory', perm: 'inventory' },
  { id: 'dispensing', label: 'Medicine Dispensing', icon: 'dispensing', short: 'Dispense', perm: 'dispensing' },
  { id: 'services', label: 'Health Services', icon: 'services', short: 'Services', perm: 'services' },
  { id: 'consultations', label: 'Consultations', icon: <ClipboardPlus size={22} strokeWidth={1.6} />, short: 'Consults', perm: 'consultations' },
  { id: 'vaccinations', label: 'Vaccinations', icon: <Syringe size={22} strokeWidth={1.6} />, short: 'Vaccines', perm: 'vaccinations' },
  { id: 'botika', label: 'Rolling Botika & E-Pila', icon: 'botika', short: 'Botika', perm: 'botika' },
  { id: 'announcements', label: 'Announcements', icon: <Icon name="r-announce" className="ic-sm" />, short: 'News', perm: 'announcements' },
  { id: 'smile-knowledge', label: 'Ask SMILE Knowledge', icon: <BookOpenText size={22} strokeWidth={1.6} />, short: 'SMILE', perm: 'smile-knowledge' },
  { id: 'analytics', label: 'Analytics & Reports', icon: 'analytics', short: 'Reports', perm: 'analytics' },
  { id: 'staff', label: 'Staff & Roles', icon: <UserCog size={22} strokeWidth={1.6} />, short: 'Staff', perm: 'staff' },
  { id: 'it-support', label: 'IT Support & Sync', icon: <LifeBuoy size={22} strokeWidth={1.6} />, short: 'Support', perm: 'it-support' },
]

const STAFF_BOTTOM_ORDER = ['dashboard', 'residents', 'dispensing', 'inventory', 'consultations', 'botika']
const SETTINGS: NavItem = { id: 'preferences', label: 'Settings', icon: 'settings' }
const STAFF_PROFILE_MENU: NavItem[] = [SETTINGS]

const RESIDENT_NAV: NavItem[] = [
  { id: 'my-home', label: 'Home', icon: 'dashboard' },
  { id: 'my-schedule', label: 'Schedule', icon: 'r-schedule' },
  { id: 'my-booking', label: 'Appointment & E-Pila', icon: 'r-appointment', short: 'E-Pila' },
  { id: 'my-history', label: 'Health History', icon: 'r-history', short: 'History' },
  { id: 'my-profile', label: 'Profile & QR ID', icon: 'r-profile', short: 'Profile' },
  { id: 'my-announcements', label: 'Announcements', icon: 'r-announce', short: 'News' },
  { id: 'ask-smile', label: 'Smile Assistant', icon: 'r-ask', short: 'Assistant' },
]
const RESIDENT_PROFILE_MENU: NavItem[] = [
  { id: 'my-profile', label: 'Profile & QR ID', icon: 'r-profile' },
  { id: 'my-settings', label: 'Settings', icon: 'settings' },
]
const RESIDENT_BOTTOM = ['my-home', 'my-schedule', 'my-booking', 'ask-smile', 'my-profile']
const RESIDENT_ROUTES = new Set([...RESIDENT_NAV.map((n) => n.id), 'my-help', 'my-settings'])
const STAFF_ROUTES = new Set([...STAFF_NAV.map((n) => n.id), 'preferences'])

const readHash = () => window.location.hash.replace(/^#/, '')

export default function App() {
  return (
    <ToastProvider>
      <DataProvider>
        <Router />
        <Splash />
      </DataProvider>
    </ToastProvider>
  )
}

function Router() {
  const store = useStore()
  const { setActor, refreshAll } = store
  const [session, setSession] = useState<Session | null>(() => currentSession())
  const [authChecked, setAuthChecked] = useState(false)
  const [route, setRoute] = useState(readHash)

  const scrollTopZero = () => {
    window.scrollTo({ top: 0 })
    document.documentElement.scrollTop = 0
    document.body.scrollTop = 0
  }

  useEffect(() => {
    const on = () => {
      setRoute(readHash())
      scrollTopZero()
    }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])

  const go = useCallback((r: string) => {
    if (readHash() !== r) window.location.hash = r
    setRoute(r)
    scrollTopZero()
  }, [])

  // Validate cookie/JWT session against MySQL on mount
  useEffect(() => {
    verifyServerSession()
      .then((verified) => {
        setSession(verified)
        setAuthChecked(true)
        if (verified) refreshAll()
      })
      .catch(() => setAuthChecked(true))
  }, [refreshAll])

  useEffect(() => {
    setActor(session ? { name: session.name, role: session.role } : null)
  }, [session, setActor])

  // Lost-device protection: the server locked this account or signed it out everywhere
  useEffect(() => {
    setRemoteTerminationHandler((code, message) => {
      void terminateLocalSession(code, message)
    })
    const onRemote = () => {
      setSession(null)
      go('login')
      void refreshAll()
    }
    window.addEventListener(REMOTE_SIGNOUT_EVENT, onRemote)
    return () => window.removeEventListener(REMOTE_SIGNOUT_EVENT, onRemote)
  }, [go, refreshAll])

  const signOut = async () => {
    await logout()
    setSession(null)
    await refreshAll()
    go('login')
  }

  // Default landing route normalization when authenticated
  useEffect(() => {
    if (!session || route.startsWith('display')) return
    if (!route || route === 'home' || route === 'login') {
      go(session.kind === 'resident' ? 'my-home' : 'dashboard')
    }
  }, [session, route, go])

  if (route.startsWith('display')) return <Display />

  if (!authChecked && !session) {
    return (
      <div className="auth-page">
        <div className="card narrow stack" style={{ textAlign: 'center', padding: 32 }}>
          <p className="muted">Connecting to SMILECare Taytay MHO…</p>
        </div>
      </div>
    )
  }

  if (!session) {
    if (route === 'login' || route === 'register' || STAFF_ROUTES.has(route) || RESIDENT_ROUTES.has(route)) {
      return (
        <>
        <Login
          initialMode={route === 'register' ? 'register' : 'login'}
          onBack={() => go('home')}
          onLogin={async (s) => {
            sessionStorage.removeItem('smilecare-signin-notice')
            startSplash()
            try {
              setSession(s)
              go(s.kind === 'staff' ? 'dashboard' : 'my-home')
              await refreshAll()
            } finally {
              endSplash()
            }
          }}
        />
        <InstallPwaBanner floating />
        </>
      )
    }
    return (
      <>
        <Home onLogin={(mode) => go(mode === 'register' ? 'register' : 'login')} />
        <InstallPwaBanner floating />
      </>
    )
  }

  if (session.kind === 'resident') {
    if (STAFF_ROUTES.has(route)) {
      return (
        <Layout
          route={route}
          go={go}
          name={session.name}
          subtitle="Resident"
          nav={RESIDENT_NAV}
          bottom={RESIDENT_BOTTOM.map((id) => RESIDENT_NAV.find((n) => n.id === id)!)}
          helpRoute="my-help"
          showDisclaimer
          onLogout={signOut}
          onProfile={() => go('my-profile')}
          profileMenu={RESIDENT_PROFILE_MENU}
        >
          <AccessDenied role="RESIDENT" attemptedRoute={route} onReturnHome={() => go('my-home')} />
        </Layout>
      )
    }
    return <ResidentApp session={session} route={route} go={go} onLogout={signOut} />
  }

  return <StaffApp session={session} route={route} go={go} onLogout={signOut} onSession={setSession} />
}

function StaffApp({
  session,
  route,
  go,
  onLogout,
  onSession,
}: {
  session: Session
  route: string
  go: (r: string) => void
  onLogout: () => void
  onSession: (s: Session) => void
}) {
  const { conflictCount, data } = useStore()
  const openSupport = data.support.filter((s) => s.status === 'OPEN').length
  const nav = STAFF_NAV.filter((n) => can(session, n.perm)).map((n) =>
    n.id === 'it-support' ? { ...n, badge: conflictCount + openSupport } : n
  )
  const bottom = [
    ...(STAFF_BOTTOM_ORDER.map((id) => nav.find((n) => n.id === id)).filter(Boolean) as NavItem[]),
    ...nav.filter((n) => !STAFF_BOTTOM_ORDER.includes(n.id)),
    SETTINGS,
  ]

  // Strict Route Guard: render explicit 403 AccessDenied screen if attempting unauthorized route
  const navRoute = route === 'sync-conflicts' ? 'it-support' : route // old link, now a tab of IT Support & Sync
  const navEntry = STAFF_NAV.find((n) => n.id === navRoute)
  const isForbiddenStaffRoute =
    RESIDENT_ROUTES.has(route) || (route !== 'preferences' && route !== '' && (!navEntry || !can(session, navEntry.perm)))

  const pages: Record<string, ReactNode> = {
    dashboard: <Dashboard go={go} session={session} />,
    residents: <Residents session={session} />,
    inventory: <Inventory session={session} />,
    services: <Services session={session} />,
    dispensing: <Dispensing session={session} />,
    consultations: <Consultations session={session} />,
    vaccinations: <Vaccinations session={session} />,
    botika: <Botika session={session} />,
    announcements: <Announcements session={session} />,
    'smile-knowledge': <SmileKnowledge />,
    analytics: <Analytics session={session} />,
    staff: <StaffPage session={session} />,
    // old Sync Conflicts links (e.g. in notifications) open the combined page on its Sync tab
    'sync-conflicts': <SupportSync key="sync" initial="sync" />,
    'it-support': <SupportSync key="support" />,
    preferences: <Preferences session={session} onSession={onSession} onLogout={onLogout} />,
  }

  return (
    <Layout
      route={navRoute}
      go={go}
      name={session.name}
      subtitle={session.title ? `${session.role} • ${session.title}` : session.role}
      nav={nav}
      footerNav={[SETTINGS]}
      bottom={bottom}
      onLogout={onLogout}
      onProfile={() => go('preferences')}
      profileMenu={STAFF_PROFILE_MENU}
    >
      {isForbiddenStaffRoute ? (
        <AccessDenied role={session.authoritativeRole} attemptedRoute={route} onReturnHome={() => go('dashboard')} />
      ) : (
        pages[route] ?? pages.dashboard
      )}
    </Layout>
  )
}

function ResidentApp({
  session,
  route,
  go,
  onLogout,
}: {
  session: Session
  route: string
  go: (r: string) => void
  onLogout: () => void
}) {
  const { data, loaded } = useStore()
  const { read, markRead } = useReadState(session.residentId ?? session.email)
  const resident =
    data.residents.find((r) => r.id === session.residentId) ??
    ({
      id: session.residentId || '0',
      numericId: session.numericResidentId ?? undefined,
      name: session.name,
      healthId: session.qrCodeId || 'SC-TAY-PENDING',
      signedQrPayload: session.signedQrPayload ?? undefined,
      barangay: session.barangay || 'San Juan',
      status: (session.verificationStatus as 'APPROVED' | 'PENDING' | 'REJECTED') || 'APPROVED',
      registered: new Date().toISOString().slice(0, 10),
      email: session.email,
    } as const)

  if (!loaded && data.residents.length === 0) {
    return (
      <div className="auth-page">
        <div className="card narrow stack" style={{ textAlign: 'center', padding: 32 }}>
          <p className="muted">Loading your verified SMILECare health record…</p>
        </div>
      </div>
    )
  }

  const pages: Record<string, ReactNode> = {
    'my-home': <RHome />,
    'my-schedule': <RSchedule />,
    'my-booking': <RBooking />,
    'my-history': <RHistory />,
    'my-profile': <RProfile />,
    'my-announcements': <RAnnouncements />,
    'ask-smile': <AskSmile />,
    'my-help': <RHelp />,
    'my-settings': <RSettings />,
  }
  const bottom = RESIDENT_BOTTOM.map((id) => RESIDENT_NAV.find((n) => n.id === id)!)

  return (
    <ResidentContext.Provider value={{ session, resident, go, read, markRead, onLogout }}>
      <Layout
        route={route}
        go={go}
        name={resident.name}
        subtitle={
          resident.status === 'APPROVED'
            ? `Verified Resident • Brgy. ${resident.barangay}`
            : resident.status === 'PENDING'
              ? 'Verification Pending'
              : 'Action Required'
        }
        nav={RESIDENT_NAV}
        bottom={bottom}
        helpRoute="my-help"
        // Ask SMILE already shows the disclaimer under its chat box
        showDisclaimer={route !== 'ask-smile'}
        onLogout={onLogout}
        onProfile={() => go('my-profile')}
        profileMenu={RESIDENT_PROFILE_MENU}
      >
        {pages[route] ?? pages['my-home']}
        <AskBubble route={route} go={go} />
      </Layout>
    </ResidentContext.Provider>
  )
}
