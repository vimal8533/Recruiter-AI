import { useEffect, useState } from 'react'

/**
 * Tracks elapsed wait stages during backend Gemini AI retries/fallbacks
 * so the user sees clear live progress without blocking UI interactions.
 */
export function useAiProgress(isActive, initialLabel = 'Contacting Gemini AI...') {
  const [phase, setPhase] = useState(0)

  useEffect(() => {
    if (!isActive) return undefined

    const timer0 = setTimeout(() => setPhase(0), 0)
    const timer1 = setTimeout(() => setPhase(1), 2500)
    const timer2 = setTimeout(() => setPhase(2), 7000)

    return () => {
      clearTimeout(timer0)
      clearTimeout(timer1)
      clearTimeout(timer2)
    }
  }, [isActive])

  if (!isActive) return ''
  if (phase === 1) {
    return 'Waiting for Gemini AI (automatically retrying temporary 503/429 delays)...'
  }
  if (phase === 2) {
    return 'Applying exponential backoff and configured fallback Gemini models...'
  }
  return initialLabel
}
