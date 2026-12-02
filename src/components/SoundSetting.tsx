import { useState } from 'react'
import { Volume2, VolumeX } from 'lucide-react'
import { isNotifySoundOn, playNotifySound, setNotifySoundOn } from '../lib/sound'

/** Settings row: SMILECare notification chime on/off with a preview. */
export function SoundSetting() {
  const [on, setOn] = useState(isNotifySoundOn)
  return (
    <div className="info-row">
      <span>
        <b className="block-left">
          Notification sound <span className={`status-pill ${on ? 'good' : 'neutral'}`}>{on ? 'On' : 'Off'}</span>
        </b>
        <small className="muted">Plays the SMILECare chime when a new notification arrives while the app is open.</small>
      </span>
      <span className="row-inline">
        <button type="button" className="btn btn-ghost sm" onClick={() => playNotifySound(true)} aria-label="Play notification sound">
          <Volume2 size={16} /> Play
        </button>
        <button
          type="button"
          className={`btn sm ${on ? 'btn-outline' : 'btn-primary'}`}
          onClick={() => {
            setNotifySoundOn(!on)
            setOn(!on)
            if (!on) playNotifySound(true)
          }}
        >
          {on ? <><VolumeX size={16} /> Turn off</> : 'Turn on'}
        </button>
      </span>
    </div>
  )
}
