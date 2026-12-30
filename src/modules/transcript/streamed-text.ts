// Essential streaming text cadence: network deltas may arrive in bursts; painting eases
// toward the latest full text one animation frame at a time, then goes idle (no runaway
// rAF loop). Exact content is always used when settled or reduced-motion is preferred.
import { useEffect, useRef, useState } from 'react'

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

export interface StreamStep {
  text: string
  done: boolean
}

/** Pure easing step used by the hook and unit tests. */
export function nextStreamedText(current: string, target: string, factor = 0.34): StreamStep {
  if (current === target) return { text: target, done: true }
  // Target reset/shorter (or replaced): snap instead of slicing stale content.
  if (current.length >= target.length || !target.startsWith(current)) {
    return { text: target, done: true }
  }
  const remaining = target.length - current.length
  const step = Math.max(1, Math.ceil(remaining * Math.min(0.9, Math.max(0.05, factor))))
  const text = target.slice(0, current.length + step)
  return { text, done: text.length >= target.length }
}

export function useSmoothText(full: string, streaming: boolean): string {
  const [shown, setShown] = useState(full)
  const shownRef = useRef(full)
  const targetRef = useRef(full)
  targetRef.current = full

  useEffect(() => {
    if (!streaming || prefersReducedMotion()) {
      shownRef.current = full
      setShown(full)
      return
    }
    if (shownRef.current === full) return
    if (shownRef.current.length >= full.length || !full.startsWith(shownRef.current)) {
      shownRef.current = full
      setShown(full)
      return
    }
    let frame = 0
    const tick = (): void => {
      const target = targetRef.current
      const step = nextStreamedText(shownRef.current, target)
      if (step.text !== shownRef.current) {
        shownRef.current = step.text
        setShown(step.text)
      }
      if (!step.done && shownRef.current !== target) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [full, streaming])

  return streaming ? shown : full
}
