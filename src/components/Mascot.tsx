/**
 * SMILE, the SMILECare mascot. Poses live in public/mascot (made from the mascot sheet with
 * scripts/mascot-cutout.py: transparent background, off-brand yellow/pink effects removed).
 */
export type MascotPose = 'wave' | 'hello' | 'think' | 'love' | 'explain' | 'head'

const ALT: Record<MascotPose, string> = {
  wave: 'SMILE, the SMILECare mascot, waving hello',
  hello: 'SMILE, the SMILECare mascot',
  think: 'SMILE thinking',
  love: 'SMILE, delighted',
  explain: 'SMILE explaining with a clipboard',
  head: 'SMILE',
}

export function Mascot({
  pose,
  height,
  className,
  decorative,
}: {
  pose: MascotPose
  /** Rendered height in px (width follows the pose's proportions) */
  height: number
  className?: string
  /** Hide from screen readers when the text next to it already says the same */
  decorative?: boolean
}) {
  return (
    <img
      src={`/mascot/smile-${pose}.webp`}
      alt={decorative ? '' : ALT[pose]}
      aria-hidden={decorative || undefined}
      height={height}
      style={{ height, width: 'auto' }}
      className={`mascot ${className ?? ''}`}
      draggable={false}
      decoding="async"
    />
  )
}
