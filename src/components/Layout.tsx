import { isValidElement, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { ChevronDown, LogOut, Menu, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { Icon, type IconName } from './Icon'
import { useStore } from '../lib/store'
import { initials } from '../lib/utils'
import { Modal } from './ui'
import { NON_DIAGNOSTIC_DISCLAIMER, PROJECT } from '../config'
import { BrandLogo, BrandMark } from './BrandMark'
import { NotificationCenter } from './NotificationCenter'
import { InstallPwaBanner, NetworkSyncPill, SwUpdateBanner } from './PwaBanners'

export interface NavItem {
  id: string
  label: string
  icon: IconName | ReactElement
  short?: string
  badge?: number
}

export interface Notice {
  key: string
  icon: ReactNode
  title: string
  text: string
  to: string
  unread?: boolean
}

const renderIcon = (icon: NavItem['icon']) => (isValidElement(icon) ? icon : <Icon name={icon as IconName} />)

export function Logo({ light, compact }: { light?: boolean; compact?: boolean }) {
  if (compact) return <BrandMark size={42} light={light} />
  return <BrandLogo size={light ? 56 : 44} light={light} />
}

export function Layout({
  route,
  go,
  name,
  subtitle,
  nav,
  bottom,
  footerNav,
  onLogout,
  onProfile,
  profileMenu,
  helpRoute,
  showDisclaimer,
  children,
}: {
  route: string
  go: (r: string) => void
  name: string
  subtitle: string
  nav: NavItem[]
  bottom: NavItem[]
  footerNav?: NavItem[]
  notices?: Notice[]
  onNoticesOpen?: () => void
  onLogout: () => void
  onProfile: () => void
  /** Items in the dropdown under the profile button (Sign out is always added). */
  profileMenu?: NavItem[]
  helpRoute?: string
  showDisclaimer?: boolean
  children: ReactNode
}) {
  const { online, pending } = useStore()
  const [moreOpen, setMoreOpen] = useState(false)
  const [help, setHelp] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const profileRef = useRef<HTMLDivElement>(null)
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('smilecare:sidebar_collapsed') === '1')
  const bnRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const box = bnRef.current
    const el = box?.querySelector<HTMLElement>('.bn-item.active')
    if (box && el) box.scrollTo({ left: el.offsetLeft - (box.clientWidth - el.clientWidth) / 2, behavior: 'smooth' })
  }, [route])

  useEffect(() => {
    if (!profileOpen) return
    const onDown = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) setProfileOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setProfileOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [profileOpen])

  useEffect(() => setProfileOpen(false), [route])

  const toggleSidebar = () => {
    setCollapsed((prev) => {
      const next = !prev
      localStorage.setItem('smilecare:sidebar_collapsed', next ? '1' : '0')
      return next
    })
  }

  const navTo = (id: string) => {
    go(id)
    setMoreOpen(false)
  }

  const item = ({ id, label, icon, badge }: NavItem) => (
    <button
      key={id}
      title={collapsed ? label : undefined}
      className={`nav-item ${route === id ? 'active' : ''}`}
      onClick={() => navTo(id)}
      aria-current={route === id ? 'page' : undefined}
    >
      <span className="nav-ic">{renderIcon(icon)}</span>
      <span>
        {label}
        {badge && badge > 0 ? (
          <span className="status-pill crit" style={{ marginLeft: 8, padding: '1px 6px', fontSize: 10 }}>
            {badge}
          </span>
        ) : null}
      </span>
    </button>
  )

  return (
    <div className={`shell ${collapsed ? 'sidebar-collapsed' : ''}`}>
      <aside className="sidebar">
        <div className="sidebar-top">
          <Logo compact={collapsed} />
          <button
            type="button"
            className="sidebar-collapse-btn hide-phone"
            onClick={toggleSidebar}
            aria-label={collapsed ? 'Expand sidebar navigation' : 'Collapse sidebar navigation'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
        </div>

        <nav className="nav">
          {nav.map(item)}
          {footerNav?.map(item)}
        </nav>

        <div className="nav-bottom">
          <button className="nav-help" title={collapsed ? 'Need help?' : undefined} onClick={() => (helpRoute ? navTo(helpRoute) : setHelp(true))}>
            <span className="nav-ic">
              <Icon name="help" />
            </span>
            <span>
              <b>Need help?</b>
              <small>Contact MHO IT</small>
            </span>
          </button>
          <button className="nav-item signout" title={collapsed ? 'Sign out' : undefined} onClick={onLogout}>
            <span className="nav-ic">
              <Icon name="logout" />
            </span>
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      <div className="main">
        <SwUpdateBanner />
        <InstallPwaBanner />

        <header className="header">
          <span className="only-mobile header-logo">
            <Logo />
          </span>

          <NetworkSyncPill />

          <div className="header-right">
            <NotificationCenter onNavigate={go} settingsRoute={profileMenu?.find((m) => m.label === 'Settings')?.id} />

            <div className="profile-wrap" ref={profileRef}>
              <button
                className={`profile ${profileOpen ? 'open' : ''}`}
                onClick={() => (profileMenu ? setProfileOpen((v) => !v) : onProfile())}
                aria-haspopup={profileMenu ? 'menu' : undefined}
                aria-expanded={profileMenu ? profileOpen : undefined}
              >
                <span className="avatar">{initials(name)}</span>
                <span className="profile-text">
                  <b>{name}</b>
                  <small>{subtitle}</small>
                </span>
                {profileMenu && <ChevronDown size={16} className="profile-caret" />}
              </button>
              {profileMenu && profileOpen && (
                <div className="profile-menu" role="menu" aria-label="Account">
                  <div className="profile-menu-head">
                    <span className="avatar">{initials(name)}</span>
                    <span>
                      <b>{name}</b>
                      <small>{subtitle}</small>
                    </span>
                  </div>
                  {profileMenu.map(({ id, label, icon }) => (
                    <button key={id} role="menuitem" className={`profile-menu-item ${route === id ? 'active' : ''}`} onClick={() => { setProfileOpen(false); navTo(id) }}>
                      <span className="pm-ic">{renderIcon(icon)}</span>
                      <span>{label}</span>
                    </button>
                  ))}
                  <button
                    role="menuitem"
                    className="profile-menu-item danger"
                    onClick={() => {
                      setProfileOpen(false)
                      onLogout()
                    }}
                  >
                    <span className="pm-ic">
                      <LogOut size={18} />
                    </span>
                    <span>Sign out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {!online && (
          <div className="offline-bar" role="status">
            Offline Field Mode Active — {pending > 0 ? `${pending} transaction(s) securely signed in IndexedDB outbox.` : 'Transactions recorded offline will automatically sync when connectivity returns.'}
          </div>
        )}

        <main className="content">
          {children}
          {showDisclaimer && (
            <footer className="regulatory-banner" style={{ marginTop: 28 }}>
              {NON_DIAGNOSTIC_DISCLAIMER}
            </footer>
          )}
        </main>
      </div>

      {(() => {
        const overflow = bottom.length > 5
        const shown = overflow ? bottom.slice(0, 4) : bottom
        const rest = overflow ? bottom.slice(4) : []
        const moreActive = rest.some((r) => r.id === route)
        return (
          <>
            {moreOpen && (
              <>
                <div className="click-away more-scrim" onClick={() => setMoreOpen(false)} />
                <div className="more-pop" role="menu" aria-label="More pages">
                  <div className="more-grid">
                    {rest.map(({ id, label, short, icon }) => (
                      <button key={id} role="menuitem" className={`more-item ${route === id ? 'active' : ''}`} onClick={() => navTo(id)}>
                        <span className="bn-ic">{renderIcon(icon)}</span>
                        <span>{short ?? label}</span>
                      </button>
                    ))}
                  </div>
                  <div className="more-grid more-foot">
                    <button
                      role="menuitem"
                      className="more-item"
                      onClick={() => {
                        setMoreOpen(false)
                        if (helpRoute) navTo(helpRoute)
                        else setHelp(true)
                      }}
                    >
                      <span className="bn-ic">
                        <Icon name="help" />
                      </span>
                      <span>Need help?</span>
                    </button>
                    <button role="menuitem" className="more-item danger" onClick={onLogout}>
                      <span className="bn-ic">
                        <Icon name="logout" />
                      </span>
                      <span>Sign out</span>
                    </button>
                  </div>
                </div>
              </>
            )}

            <nav className="bottom-nav bn-fixed" aria-label="Main">
              <div className="bn-scroll" ref={bnRef}>
                {shown.map(({ id, label, short, icon }) => (
                  <button
                    key={id}
                    className={`bn-item ${route === id ? 'active' : ''}`}
                    onClick={() => navTo(id)}
                    aria-current={route === id ? 'page' : undefined}
                  >
                    <span className="bn-ic">{renderIcon(icon)}</span>
                    <span className={`bn-label ${(short ?? label).length > 8 ? 'long' : ''}`}>{short ?? label}</span>
                  </button>
                ))}
                {overflow && (
                  <button
                    className={`bn-item ${moreActive || moreOpen ? 'active' : ''}`}
                    onClick={() => setMoreOpen((v) => !v)}
                    aria-haspopup="menu"
                    aria-expanded={moreOpen}
                    aria-label="More pages"
                  >
                    <span className="bn-ic">
                      <Menu size={24} strokeWidth={1.6} />
                    </span>
                    <span className="bn-label">More</span>
                  </button>
                )}
              </div>
            </nav>
          </>
        )
      })()}

      <Modal open={help} title="MHO IT Support" subtitle={`${PROJECT.name} • ${PROJECT.operator}`} onClose={() => setHelp(false)}>
        <div className="stack">
          <p>For account, access, or Rolling Botika tablet sync support, contact the Municipal Health Office IT desk:</p>
          <div className="info-row">
            <span className="muted">Email</span>
            <b>{PROJECT.supportEmail}</b>
          </div>
          <div className="info-row">
            <span className="muted">Phone</span>
            <b>{PROJECT.supportPhone}</b>
          </div>
          <div className="info-row">
            <span className="muted">Address</span>
            <b>{PROJECT.supportAddress}</b>
          </div>
          <div className="info-row">
            <span className="muted">Hours</span>
            <b>{PROJECT.supportHours}</b>
          </div>
        </div>
      </Modal>
    </div>
  )
}
