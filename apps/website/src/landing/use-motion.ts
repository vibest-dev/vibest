import { useEffect, useState, type RefObject } from "react"

export const useMotion = (root: RefObject<HTMLElement | null>) => {
  const [moving, setMoving] = useState(false)

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined

    setMoving(true)

    const observer = new IntersectionObserver(([entry]) => {
      for (const svg of root.current?.querySelectorAll("svg") ?? []) {
        if (entry?.isIntersecting) svg.unpauseAnimations()
        else svg.pauseAnimations()
      }
    })

    if (root.current) observer.observe(root.current)

    return () => observer.disconnect()
  }, [root])

  return moving
}
