/** Light / dark appearance. The choice is kept per device; "system" follows the phone or computer setting. */
export type ThemePref = 'light' | 'dark' | 'system'
const KEY = 'smilecare:theme'
const media = () => window.matchMedia?.('(prefers-color-scheme: dark)')

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'dark' || v === 'light' ? v : 'system'
  } catch {
    return 'system'
  }
}

export const resolveTheme = (p: ThemePref = getThemePref()) =>
  p === 'system' ? (media()?.matches ? 'dark' : 'light') : p

export function applyTheme(p: ThemePref = getThemePref()) {
  const t = resolveTheme(p)
  document.documentElement.dataset.theme = t
  document.documentElement.style.colorScheme = t
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#0f1f29' : '#006398')
  window.dispatchEvent(new CustomEvent('smilecare:theme', { detail: t }))
}

export function setThemePref(p: ThemePref) {
  try {
    if (p === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, p)
  } catch {
    /* private mode: applies for this visit only */
  }
  applyTheme(p)
}

/** Call once at start-up: applies the saved choice and follows the device while on "system". */
export function initTheme() {
  applyTheme()
  media()?.addEventListener?.('change', () => getThemePref() === 'system' && applyTheme('system'))
}
