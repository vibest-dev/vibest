import { useEffect, useState } from "react"

const TICK = 30_000

export const useNow = (): number => {
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK)

    return () => clearInterval(timer)
  }, [])

  return now
}
