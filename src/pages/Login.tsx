import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, Eye, EyeOff, ShieldCheck, Upload } from 'lucide-react'
import { apiRequest } from '../lib/api'
import { loginWithServer, registerResidentWithServer, type Session } from '../lib/auth'
import { Logo } from '../components/Layout'
import { BARANGAYS } from '../lib/utils'
import { MUNICIPALITY } from '../config'

type Mode = 'login' | 'register' | 'forgot'

async function compressImage(file: File): Promise<string | undefined> {
  if (!file.type.startsWith('image/')) return undefined
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image()
      i.onload = () => res(i)
      i.onerror = rej
      i.src = url
    })
    const scale = Math.min(1, 640 / Math.max(img.width, img.height))
    const c = document.createElement('canvas')
    c.width = Math.round(img.width * scale)
    c.height = Math.round(img.height * scale)
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
    return c.toDataURL('image/jpeg', 0.72)
  } catch {
    return undefined
  } finally {
    URL.revokeObjectURL(url)
  }
}

export default function Login({
  onLogin,
  onBack,
  initialMode = 'login',
}: {
  onLogin: (s: Session) => void
  onBack: () => void
  initialMode?: Mode
}) {
  const [mode, setMode] = useState<Mode>(initialMode)
  const [f, setF] = useState({
    identifier: '',
    name: '',
    email: '',
    password: '',
    confirm: '',
    barangay: BARANGAYS[0],
    birthdate: '',
    contact: '',
    address: '',
    priority: 'NONE' as 'NONE' | 'SENIOR' | 'PWD' | 'PREGNANT',
  })
  const [doc, setDoc] = useState<{ name: string; data?: string } | null>(null)
  const [remember, setRemember] = useState(true)
  const [showPw, setShowPw] = useState(false)
  const [agree, setAgree] = useState(false)
  const [err, setErr] = useState('')
  const [notice, setNotice] = useState(() => {
    return sessionStorage.getItem('smilecare-signin-notice') || ''
  })
  // The account can be locked/signed out while this screen is already open
  useEffect(() => {
    const onRemote = (e: Event) => {
      const text = (e as CustomEvent<{ text?: string }>).detail?.text
      if (text) setNotice(text)
    }
    window.addEventListener('smilecare:remote-signout', onRemote)
    return () => window.removeEventListener('smilecare:remote-signout', onRemote)
  }, [])
  const [busy, setBusy] = useState(false)

  const [resetStep, setResetStep] = useState<'email' | 'code'>('email')
  const [resetCode, setResetCode] = useState('')
  const [devCodeHint, setDevCodeHint] = useState('')

  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }))

  const switchTo = (nextMode: Mode) => {
    setMode(nextMode)
    setResetStep('email')
    setDevCodeHint('')
    setErr('')
    setNotice('')
    set('password', '')
    set('confirm', '')
  }

  async function handleForgotSubmit(e: FormEvent) {
    e.preventDefault()
    setErr('')
    setBusy(true)
    try {
      if (resetStep === 'email') {
        if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) {
          throw new Error('Enter a valid email address.')
        }
        const resp = await apiRequest<{ ok: boolean; message: string; devVerificationCode?: string }>('/auth/forgot-password', {
          method: 'POST',
          body: { email: f.email.trim() },
          skipAuthRefresh: true,
        })
        if (resp.devVerificationCode) setDevCodeHint(resp.devVerificationCode)
        setResetCode('')
        setResetStep('code')
      } else {
        if (resetCode.length !== 6) throw new Error('Enter the 6-digit code.')
        if (f.password.length < 8) throw new Error('Password must be at least 8 characters.')
        if (f.password !== f.confirm) throw new Error('Passwords do not match.')
        await apiRequest('/auth/reset-password', {
          method: 'POST',
          body: { email: f.email.trim(), code: resetCode, newPassword: f.password },
          skipAuthRefresh: true,
        })
        switchTo('login')
        set('identifier', f.email.trim())
        setNotice('Password updated. Sign in below.')
      }
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : 'Unable to reset password.')
    } finally {
      setBusy(false)
    }
  }

  async function handleMainSubmit(ev: FormEvent) {
    ev.preventDefault()
    setErr('')
    setBusy(true)
    try {
      if (mode === 'login') {
        if (!f.identifier.trim()) throw new Error('Enter your email or username.')
        if (!f.password) throw new Error('Enter your password.')
        const session = await loginWithServer(f.identifier.trim(), f.password, remember)
        onLogin(session)
        return
      }

      if (!f.name.trim()) throw new Error('Enter your full name.')
      if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) throw new Error('Enter a valid email address.')
      if (!f.birthdate) throw new Error('Select your date of birth.')
      if (!f.contact.trim()) throw new Error('Enter your mobile number.')
      if (!f.address.trim()) throw new Error('Enter your address.')
      if (!doc) throw new Error('Upload one valid ID or barangay certificate.')
      if (f.password.length < 8) throw new Error('Password must be at least 8 characters.')
      if (f.password !== f.confirm) throw new Error('Passwords do not match.')
      if (!agree) throw new Error('Accept the privacy notice to continue.')

      const session = await registerResidentWithServer({
        fullName: f.name.trim(),
        email: f.email.trim(),
        password: f.password,
        barangay: f.barangay,
        birthdate: f.birthdate,
        contactNumber: f.contact.trim(),
        address: f.address.trim(),
        seniorPwdPregnant: f.priority,
        idDocumentName: doc.name,
        idDocumentData: doc.data,
        privacyConsent: true,
      })
      onLogin(session)
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : 'Sign-in failed.')
    } finally {
      setBusy(false)
    }
  }

  const heading =
    mode === 'login' ? 'Welcome Back!' : mode === 'register' ? 'Create Account' : 'Reset Password'

  const subtitle =
    mode === 'login'
      ? 'Please enter your details to continue.'
      : mode === 'register'
        ? `Resident registration for ${MUNICIPALITY}, Rizal.`
        : resetStep === 'code'
          ? `Enter the 6-digit code sent to ${f.email}.`
          : 'Enter your email to receive a reset code.'

  return (
    <div className="auth-page">
      <button type="button" className="back-link" onClick={onBack}>
        <ArrowLeft size={18} /> Back to Homepage
      </button>

      <div className="auth-card">
        <section
          className="auth-hero"
          style={{
            background: 'linear-gradient(155deg, #1684BF 0%, #2A9FD8 60%, #58BEEC 100%)',
          }}
        >
          <Logo light />
          <div className="auth-hero-copy">
            <h2>Your health journey starts here.</h2>
            <p>Connect with Taytay&apos;s Rolling Botika and health services wherever you are.</p>
          </div>
          <blockquote>
            <p>&ldquo;Hindi na kailangang pumila nang matagal. Malaking tulong sa aming seniors.&rdquo;</p>
            <cite>— Aling Lorna, Brgy. Dolores</cite>
          </blockquote>
        </section>

        <section className="auth-form">
          <h1>{heading}</h1>
          <p className="muted">{subtitle}</p>

          {mode === 'forgot' ? (
            <form className="stack" onSubmit={handleForgotSubmit} noValidate>
              {resetStep === 'email' ? (
                <label className="input-field">
                  <span>Email address</span>
                  <input
                    type="email"
                    value={f.email}
                    onChange={(e) => set('email', e.target.value)}
                    placeholder="you@example.com"
                    autoComplete="email"
                  />
                </label>
              ) : (
                <>
                  {devCodeHint && (
                    <div className="alert alert-ok" role="status">
                      Reset code: <b className="mono">{devCodeHint}</b>
                    </div>
                  )}
                  <label className="input-field">
                    <span>6-digit code</span>
                    <input
                      inputMode="numeric"
                      maxLength={6}
                      value={resetCode}
                      onChange={(e) => setResetCode(e.target.value.replace(/\D/g, ''))}
                      placeholder="000000"
                      autoComplete="one-time-code"
                    />
                  </label>
                  <label className="input-field">
                    <span>New password</span>
                    <input
                      type="password"
                      value={f.password}
                      onChange={(e) => set('password', e.target.value)}
                      placeholder="At least 8 characters"
                      autoComplete="new-password"
                    />
                  </label>
                  <label className="input-field">
                    <span>Confirm password</span>
                    <input
                      type="password"
                      value={f.confirm}
                      onChange={(e) => set('confirm', e.target.value)}
                      placeholder="Re-enter password"
                      autoComplete="new-password"
                    />
                  </label>
                </>
              )}

              {err && (
                <div className="alert alert-err" role="alert">
                  {err}
                </div>
              )}

              <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
                {resetStep === 'email' ? 'Send reset code' : 'Update password'}
              </button>
              <button type="button" className="btn btn-ghost btn-block" onClick={() => switchTo('login')}>
                Back to sign in
              </button>
            </form>
          ) : (
            <form onSubmit={handleMainSubmit} noValidate>
              {mode === 'login' ? (
                <label className="input-field">
                  <span>Email address</span>
                  <input
                    id="login-identifier"
                    value={f.identifier}
                    onChange={(e) => set('identifier', e.target.value)}
                    placeholder="you@example.com"
                    autoComplete="username"
                  />
                </label>
              ) : (
                <>
                  <label className="input-field">
                    <span>Full name</span>
                    <input
                      value={f.name}
                      onChange={(e) => set('name', e.target.value)}
                      placeholder="Juan F. Dela Cruz"
                      autoComplete="name"
                    />
                  </label>
                  <label className="input-field">
                    <span>Email address</span>
                    <input
                      type="email"
                      value={f.email}
                      onChange={(e) => set('email', e.target.value)}
                      placeholder="you@example.com"
                      autoComplete="email"
                    />
                  </label>
                  <div className="grid-2">
                    <label className="input-field">
                      <span>Barangay</span>
                      <select value={f.barangay} onChange={(e) => set('barangay', e.target.value)}>
                        {BARANGAYS.map((b) => (
                          <option key={b}>{b}</option>
                        ))}
                      </select>
                    </label>
                    <label className="input-field">
                      <span>Date of birth</span>
                      <input type="date" value={f.birthdate} onChange={(e) => set('birthdate', e.target.value)} />
                    </label>
                  </div>
                  <div className="grid-2">
                    <label className="input-field">
                      <span>Mobile number</span>
                      <input
                        value={f.contact}
                        onChange={(e) => set('contact', e.target.value)}
                        placeholder="0917 123 4567"
                        autoComplete="tel"
                      />
                    </label>
                    <label className="input-field">
                      <span>Priority lane</span>
                      <select value={f.priority} onChange={(e) => set('priority', e.target.value)}>
                        <option value="NONE">Regular</option>
                        <option value="SENIOR">Senior Citizen</option>
                        <option value="PWD">PWD</option>
                        <option value="PREGNANT">Pregnant</option>
                      </select>
                    </label>
                  </div>
                  <label className="input-field">
                    <span>Address</span>
                    <input
                      value={f.address}
                      onChange={(e) => set('address', e.target.value)}
                      placeholder="House no., street, purok"
                    />
                  </label>
                  <label className="upload">
                    <Upload size={20} />
                    <span>
                      <b>{doc ? doc.name : 'Upload valid ID or barangay certificate'}</b>
                      <small>{doc ? 'Tap to replace' : 'Photo or PDF'}</small>
                    </span>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={async (e) => {
                        const file = e.target.files?.[0]
                        if (file) setDoc({ name: file.name, data: await compressImage(file) })
                      }}
                    />
                  </label>
                </>
              )}

              <label className="input-field">
                <span>Password</span>
                <div className="pw">
                  <input
                    id="login-password"
                    type={showPw ? 'text' : 'password'}
                    value={f.password}
                    onChange={(e) => set('password', e.target.value)}
                    placeholder="••••••••"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  />
                  <button
                    type="button"
                    className="icon-btn sm"
                    onClick={() => setShowPw((v) => !v)}
                    aria-label={showPw ? 'Hide password' : 'Show password'}
                  >
                    {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </label>

              {mode === 'register' && (
                <>
                  <label className="input-field">
                    <span>Confirm password</span>
                    <input
                      type={showPw ? 'text' : 'password'}
                      value={f.confirm}
                      onChange={(e) => set('confirm', e.target.value)}
                      placeholder="••••••••"
                      autoComplete="new-password"
                    />
                  </label>
                  <label className="check">
                    <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I agree to the
                    Data Privacy Act (RA 10173) notice.
                  </label>
                </>
              )}

              {mode === 'login' && (
                <div className="auth-row">
                  <label className="check">
                    <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember me
                  </label>
                  <button type="button" className="link" onClick={() => switchTo('forgot')}>
                    Forgot Password?
                  </button>
                </div>
              )}

              {notice && mode === 'login' && (
                <div className="alert alert-ok" role="status">
                  {notice}
                </div>
              )}
              {err && (
                <div className="alert alert-err" role="alert">
                  {err}
                </div>
              )}

              <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
                <ShieldCheck size={18} />
                {busy ? 'Signing in…' : mode === 'login' ? 'Sign in securely' : 'Create account'}
              </button>
            </form>
          )}

          <p className="auth-switch">
            {mode === 'login' ? (
              <>
                New to SMILECare?{' '}
                <button type="button" className="link" onClick={() => switchTo('register')}>
                  Create an account
                </button>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <button type="button" className="link" onClick={() => switchTo('login')}>
                  Sign in
                </button>
              </>
            )}
          </p>
        </section>
      </div>
    </div>
  )
}
