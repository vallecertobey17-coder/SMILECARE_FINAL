import { useEffect, useState } from 'react'
import { BrandMark } from './BrandMark'
import { useStore } from '../lib/store'

const MIN_MS = 1500 // let the logo animation finish
const MAX_MS = 12000 // never block the app longer than this (e.g. a sleeping server)

/** Starting animation: the SMILECare mark pops in, the wordmark slides in beside it, then it fades into the app.
 *  Plays every time the site is opened or reloaded, stays until the first data load finishes (tap to skip). */
export function Splash() {
  const { loaded } = useStore()
  const [phase, setPhase] = useState<'show' | 'out' | 'done'>('show')
  const [minDone, setMinDone] = useState(false)
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    const a = setTimeout(() => setMinDone(true), MIN_MS)
    const b = setTimeout(() => setSlow(true), 4000)
    const c = setTimeout(() => setPhase((p) => (p === 'show' ? 'out' : p)), MAX_MS)
    return () => {
      clearTimeout(a)
      clearTimeout(b)
      clearTimeout(c)
    }
  }, [])

  useEffect(() => {
    if (phase === 'show' && minDone && loaded) setPhase('out')
  }, [phase, minDone, loaded])

  useEffect(() => {
    if (phase !== 'out') return
    const t = setTimeout(() => setPhase('done'), 500)
    return () => clearTimeout(t)
  }, [phase])

  if (phase === 'done') return null
  return (
    <div className={`splash ${phase === 'out' ? 'out' : ''}`} role="presentation" onClick={() => setPhase('done')}>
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
