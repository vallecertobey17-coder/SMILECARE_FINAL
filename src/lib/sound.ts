/** SMILECare notification chime (public/sounds/smilecare-notify.wav, made by scripts/make-notify-sound.py). */
const SOUND_URL = '/sounds/smilecare-notify.wav'
const PREF_KEY = 'smilecare:notify-sound'

let audio: HTMLAudioElement | null = null
let lastPlayed = 0

export const isNotifySoundOn = () => {
  try {
    return localStorage.getItem(PREF_KEY) !== 'off'
  } catch {
    return true
  }
}

export function setNotifySoundOn(on: boolean) {
  try {
    localStorage.setItem(PREF_KEY, on ? 'on' : 'off')
  } catch {
    // ignore storage errors
  }
}

/**
 * Plays the chime. `force` is for the Settings preview. Repeats within 3 s are skipped so a push message
 * and the bell refresh arriving together only ring once. Browsers only allow sound after the user has
 * tapped the page at least once, so a failed play is ignored silently.
 */
export function playNotifySound(force = false) {
  if (!force && !isNotifySoundOn()) return
  const now = Date.now()
  if (!force && now - lastPlayed < 3000) return
  lastPlayed = now
  try {
    audio = audio ?? new Audio(SOUND_URL)
    audio.volume = 0.8
    audio.currentTime = 0
    void audio.play().catch(() => undefined)
  } catch {
    // Audio not available
  }
}

/** Ring when the service worker receives a push while SMILECare is open. */
export function listenForPushSound() {
  if (!('serviceWorker' in navigator)) return
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
    if (e.data?.type === 'SMILECARE_NOTIFY_SOUND') playNotifySound()
  })
}
