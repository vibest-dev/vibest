import { useEffect, useState } from "react"

export const useNow = (every = 30_000, runs = true): number => {
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    if (!runs) return
    const timer = setInterval(() => setNow(Date.now()), every)

    return () => clearInterval(timer)
  }, [every, runs])

  return now
}
