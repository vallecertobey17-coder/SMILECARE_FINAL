import { useState, type FormEvent } from 'react'
import { ArrowLeft, Eye, EyeOff, ShieldCheck, Upload } from 'lucide-react'
import { apiRequest } from '../lib/api'
import { loginWithServer, registerResidentWithServer, type Session } from '../lib/auth'
import { Logo } from '../components/Layout'
import { BARANGAYS } from '../lib/utils'
import { MUNICIPALITY, NON_DIAGNOSTIC_DISCLAIMER, PROJECT } from '../config'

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
  const [notice, setNotice] = useState('')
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
          throw new Error('Please enter a valid registered email address.')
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
        if (resetCode.length !== 6) throw new Error('Enter the 6-digit verification code.')
        if (f.password.length < 8) throw new Error('New password must be at least 8 characters.')
        if (f.password !== f.confirm) throw new Error('Passwords do not match.')
        await apiRequest('/auth/reset-password', {
          method: 'POST',
          body: { email: f.email.trim(), code: resetCode, newPassword: f.password },
          skipAuthRefresh: true,
        })
        switchTo('login')
        set('identifier', f.email.trim())
        setNotice('Your password has been updated. Sign in with your new password.')
      }
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : 'Unable to process password reset.')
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
        if (!f.identifier.trim()) throw new Error('Please enter your email address or username.')
        if (!f.password) throw new Error('Please enter your password.')
        const session = await loginWithServer(f.identifier.trim(), f.password, remember)
        onLogin(session)
        return
      }

      // Strictly Resident Registration Only (MHO Staff accounts can ONLY be provisioned by an Administrator)
      if (!f.name.trim()) throw new Error('Please enter your full legal name.')
      if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) throw new Error('Please enter a valid email address.')
      if (!f.birthdate) throw new Error('Please enter your date of birth.')
      if (!f.contact.trim()) throw new Error('Please enter your mobile number.')
      if (!f.address.trim()) throw new Error('Please enter your Taytay residential address.')
      if (!doc) throw new Error('Please upload one valid government ID or barangay certificate.')
      if (f.password.length < 8) throw new Error('Password must be at least 8 characters.')
      if (f.password !== f.confirm) throw new Error('Passwords do not match.')
      if (!agree) throw new Error('Please accept the RA 10173 Data Privacy consent notice to register.')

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
      setErr(ex instanceof Error ? ex.message : 'Authentication failed.')
    } finally {
      setBusy(false)
    }
  }

  const heading =
    mode === 'login'
      ? 'Sign in to SMILECare'
      : mode === 'register'
        ? 'Register as Taytay Resident'
        : 'Reset your password'

  const subtitle =
    mode === 'login'
      ? 'Unified portal — your authorized workspace is detected automatically upon sign-in.'
      : mode === 'register'
        ? `Create your resident health profile for ${MUNICIPALITY}, Rizal. (MHO staff accounts are provisioned exclusively by the Administrator.)`
        : resetStep === 'code'
          ? `Enter the 6-digit verification code for ${f.email} and choose a new password.`
          : 'Enter your registered email address to receive a 6-digit verification code.'

  return (
    <div className="auth-page">
      <button type="button" className="back-link" onClick={onBack}>
        <ArrowLeft size={18} /> Back to Homepage
      </button>

      <div className="auth-card">
        <section
          className="auth-hero"
          style={{
            backgroundImage:
              'linear-gradient(160deg, rgba(11, 53, 92, 0.92) 0%, rgba(15, 76, 129, 0.88) 65%, rgba(13, 148, 136, 0.85) 100%), url(/images/community-consultation.webp)',
            backgroundSize: 'cover',
            backgroundPosition: 'center',
          }}
        >
          <Logo light />
          <div className="auth-hero-copy">
            <h2>Serbisyong May Ngiti!</h2>
            <p>
              Official Rolling Botika Mobile Health &amp; Pharmacy Information System of the {PROJECT.operator}.
            </p>
          </div>
          <blockquote>
            <p>&ldquo;Hindi na kailangang pumila nang matagal. Malaking tulong sa aming seniors at pamilya sa Taytay.&rdquo;</p>
            <cite>— Aling Maria, Brgy. Dolores</cite>
          </blockquote>
        </section>

        <section className="auth-form">
          <h1>{heading}</h1>
          <p className="muted">{subtitle}</p>

          {mode === 'forgot' ? (
            <form className="stack" onSubmit={handleForgotSubmit} noValidate>
              {resetStep === 'email' ? (
                <label className="input-field">
                  <span>Registered email address</span>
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
                      Verification code issued: <b className="mono">{devCodeHint}</b>
                    </div>
                  )}
                  <label className="input-field">
                    <span>6-digit verification code</span>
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
                    <span>Confirm new password</span>
                    <input
                      type="password"
                      value={f.confirm}
                      onChange={(e) => set('confirm', e.target.value)}
                      placeholder="Re-enter new password"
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
                {resetStep === 'email' ? 'Send Verification Code' : 'Update Password'}
              </button>
              <button type="button" className="btn btn-ghost btn-block" onClick={() => switchTo('login')}>
                Back to Sign In
              </button>
            </form>
          ) : (
            <form onSubmit={handleMainSubmit} noValidate>
              {mode === 'login' ? (
                <label className="input-field">
                  <span>Email address or username</span>
                  <input
                    id="login-identifier"
                    value={f.identifier}
                    onChange={(e) => set('identifier', e.target.value)}
                    placeholder="name@example.com or username"
                    autoComplete="username"
                  />
                </label>
              ) : (
                <>
                  <label className="input-field">
                    <span>Full legal name</span>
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
                      <span>Priority Sector (Optional)</span>
                      <select value={f.priority} onChange={(e) => set('priority', e.target.value)}>
                        <option value="NONE">Regular Resident</option>
                        <option value="SENIOR">Senior Citizen (RA 9994)</option>
                        <option value="PWD">Person with Disability (RA 10754)</option>
                        <option value="PREGNANT">Pregnant / Maternal</option>
                      </select>
                    </label>
                  </div>
                  <label className="input-field">
                    <span>Complete Taytay Address</span>
                    <input
                      value={f.address}
                      onChange={(e) => set('address', e.target.value)}
                      placeholder="House/Blk/Lot, Street, Purok"
                    />
                  </label>
                  <label className="upload">
                    <Upload size={20} />
                    <span>
                      <b>{doc ? doc.name : 'Upload valid government ID or barangay certificate'}</b>
                      <small>{doc ? 'Tap to replace file' : 'Reviewed by Taytay Municipal Health Office'}</small>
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
                    <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I consent to the
                    processing of my personal and health data by the Municipality of {MUNICIPALITY}, Rizal in accordance with{' '}
                    <b>RA 10173 (Data Privacy Act of 2012)</b> and <b>RA 11223 (Universal Health Care Act)</b>.
                  </label>
                </>
              )}

              {mode === 'login' && (
                <div className="auth-row">
                  <label className="check">
                    <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Keep me signed in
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
                {busy ? 'Authenticating…' : mode === 'login' ? 'Sign In Securely' : 'Submit Resident Registration'}
              </button>
            </form>
          )}

          <p className="auth-switch">
            {mode === 'login' ? (
              <>
                Taytay resident without an account?{' '}
                <button type="button" className="link" onClick={() => switchTo('register')}>
                  Register as Resident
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

          <p className="muted small" style={{ marginTop: 14, fontSize: 11.5, lineHeight: 1.4 }}>
            {NON_DIAGNOSTIC_DISCLAIMER}
          </p>
        </section>
      </div>
    </div>
  )
}
