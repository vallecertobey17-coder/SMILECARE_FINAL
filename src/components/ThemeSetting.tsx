import { useState } from 'react'
import { Monitor, Moon, Palette, Sun } from 'lucide-react'
import { getThemePref, setThemePref, type ThemePref } from '../lib/theme'

const OPTIONS: { id: ThemePref; label: string; hint: string; icon: typeof Sun }[] = [
  { id: 'light', label: 'Light', hint: 'Bright and clear in daylight', icon: Sun },
  { id: 'dark', label: 'Dark', hint: 'Easier on the eyes at night', icon: Moon },
  { id: 'system', label: 'Match device', hint: 'Follows your phone or computer', icon: Monitor },
]

/** Settings card: choose light mode, dark mode or the device setting. Saved on this device only. */
export function ThemeSetting() {
  const [pref, setPref] = useState<ThemePref>(getThemePref)
  return (
    <section className="card">
      <div className="card-head"><h3><Palette size={18} /> Appearance</h3></div>
      <div className="theme-choices" role="radiogroup" aria-label="Appearance">
        {OPTIONS.map(({ id, label, hint, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={pref === id}
            className={`theme-choice${pref === id ? ' is-on' : ''}`}
            onClick={() => {
              setPref(id)
              setThemePref(id)
            }}
          >
            <span className={`theme-swatch ${id}`} aria-hidden="true"><Icon size={18} /></span>
            <b>{label}</b>
            <small className="muted">{hint}</small>
          </button>
        ))}
      </div>
      <p className="muted small">Saved on this device. Other people's screens are not affected.</p>
    </section>
  )
}
