import { useEffect, useState } from "react"

const HALF_A_MINUTE = 30_000

export const useNow = (every = HALF_A_MINUTE, runs = true): number => {
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    if (!runs) return
    const timer = setInterval(() => setNow(Date.now()), every)

    return () => clearInterval(timer)
  }, [every, runs])

  return now
}
