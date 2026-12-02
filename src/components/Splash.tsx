import { useEffect, useState } from 'react'
import { BrandMark } from './BrandMark'
import { useStore } from '../lib/store'

const MIN_MS = 1500 // let the logo animation finish
const MAX_MS = 12000 // never block the app longer than this (e.g. a sleeping server)

const SHOW_EVENT = 'smilecare:splash'
const READY_EVENT = 'smilecare:splash-ready'

/** Replay the loading screen (e.g. right after signing in) until `endSplash()` is called. */
export const startSplash = () => window.dispatchEvent(new Event(SHOW_EVENT))
export const endSplash = () => window.dispatchEvent(new Event(READY_EVENT))

/** Starting animation: the SMILECare mark pops in, the wordmark slides in beside it, then it fades into the app.
 *  Plays on every open/reload and after signing in, and stays until the data has loaded (tap to skip). */
export function Splash() {
  const { loaded } = useStore()
  const [run, setRun] = useState(0)
  const [phase, setPhase] = useState<'show' | 'out' | 'done'>('show')
  const [minDone, setMinDone] = useState(false)
  const [slow, setSlow] = useState(false)
  const [ready, setReady] = useState(false)

  // First open: wait for the initial data load
  useEffect(() => {
    if (run === 0 && loaded) setReady(true)
  }, [run, loaded])

  // Replays (sign-in): wait for the caller to say the data is ready
  useEffect(() => {
    const onShow = () => {
      setRun((r) => r + 1)
      setReady(false)
      setMinDone(false)
      setSlow(false)
      setPhase('show')
    }
    const onReady = () => setReady(true)
    window.addEventListener(SHOW_EVENT, onShow)
    window.addEventListener(READY_EVENT, onReady)
    return () => {
      window.removeEventListener(SHOW_EVENT, onShow)
      window.removeEventListener(READY_EVENT, onReady)
    }
  }, [])

  useEffect(() => {
    const a = setTimeout(() => setMinDone(true), MIN_MS)
    const b = setTimeout(() => setSlow(true), 4000)
    const c = setTimeout(() => setPhase((p) => (p === 'show' ? 'out' : p)), MAX_MS)
    return () => {
      clearTimeout(a)
      clearTimeout(b)
      clearTimeout(c)
    }
  }, [run])

  useEffect(() => {
    if (phase === 'show' && minDone && ready) setPhase('out')
  }, [phase, minDone, ready])

  useEffect(() => {
    if (phase !== 'out') return
    const t = setTimeout(() => setPhase('done'), 500)
    return () => clearTimeout(t)
  }, [phase])

  if (phase === 'done') return null
  return (
    <div key={run} className={`splash ${phase === 'out' ? 'out' : ''}`} role="presentation" onClick={() => setPhase('done')}>
      <div className="splash-inner">
        <span className="splash-mark"><BrandMark size={84} /></span>
        <span className="splash-wm"><b>SMILE</b><i>Care</i></span>
      </div>
      <p className="splash-tag">Integrated Health Information System • Taytay, Rizal</p>
      <span className="splash-bar"><span /></span>
      {slow && phase === 'show' && <p className="splash-slow">Connecting to the SMILECare server…</p>}
    </div>
  )
}
