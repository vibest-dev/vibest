import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react"

export type SceneState = "new" | "playing" | "paused" | "done"

export type SceneEvent = readonly [number, () => void]

const noopSubscribe = () => () => {}

export const useHydrated = () =>
  useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  )

export const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches

const retriggerClass = (element: HTMLElement | null, className: string) => {
  if (!element || prefersReducedMotion()) return

  element.classList.remove(className)
  void element.offsetWidth
  element.classList.add(className)
}

export const triggerHop = (element: HTMLElement | null) => retriggerClass(element, "hop")

export const triggerGreet = (element: HTMLElement | null) => retriggerClass(element, "greet")

export const launchMail = (from: HTMLElement | null, to: HTMLElement | null, ms = 600) => {
  if (!from || !to || prefersReducedMotion()) return

  const box = from.closest(".v")

  if (!box) return

  const origin = box.getBoundingClientRect()
  const square = document.createElement("i")

  square.className = "mail"
  square.setAttribute("aria-hidden", "true")
  square.style.setProperty("--t", `${ms}ms`)

  const fromRect = from.getBoundingClientRect()
  const toRect = to.getBoundingClientRect()

  square.style.setProperty("--x0", `${fromRect.x - origin.x + fromRect.width / 2}px`)
  square.style.setProperty("--y0", `${fromRect.y - origin.y + fromRect.height / 2}px`)
  square.style.setProperty("--x1", `${toRect.x - origin.x + toRect.width / 2}px`)
  square.style.setProperty("--y1", `${toRect.y - origin.y + toRect.height / 2}px`)

  square.onanimationend = (event) => {
    if (event.target === square) square.remove()
  }

  box.append(square)
}

export const useScene = ({
  sectionRef,
  buildTimeline,
  hasPreInteraction,
}: {
  readonly sectionRef: RefObject<HTMLElement | null>
  readonly buildTimeline: () => readonly SceneEvent[]
  readonly hasPreInteraction?: () => boolean
}) => {
  const hydrated = useHydrated()
  const [state, setState] = useState<SceneState>("new")
  const stateRef = useRef<SceneState>("new")
  const hasPlayedRef = useRef(false)
  const atEndRef = useRef(false)
  const userInteractedRef = useRef(false)
  const stepsRef = useRef<readonly SceneEvent[]>([])
  const nextRef = useRef(0)
  const timeRef = useRef(0)
  const lastRef = useRef(0)
  const rafRef = useRef<number | undefined>(undefined)
  const observerRef = useRef<IntersectionObserver | undefined>(undefined)
  const buildRef = useRef(buildTimeline)
  const preInteractionRef = useRef(hasPreInteraction)

  buildRef.current = buildTimeline
  preInteractionRef.current = hasPreInteraction

  const updateState = useCallback((next: SceneState) => {
    stateRef.current = next
    setState(next)
  }, [])

  const disconnectObserver = useCallback(() => {
    observerRef.current?.disconnect()
    observerRef.current = undefined
  }, [])

  const stopRaf = useCallback(() => {
    if (rafRef.current === undefined) return

    cancelAnimationFrame(rafRef.current)
    rafRef.current = undefined
  }, [])

  const clearMail = useCallback(() => {
    const section = sectionRef.current

    if (!section) return

    for (const item of section.querySelectorAll(".mail")) {
      item.remove()
    }

    for (const block of section.querySelectorAll(".block.greet, .block.hop")) {
      block.classList.remove("greet", "hop")
    }
  }, [sectionRef])

  const startPlayback = useCallback(() => {
    disconnectObserver()
    stopRaf()
    hasPlayedRef.current = true
    atEndRef.current = false
    updateState("playing")
    lastRef.current = performance.now()

    const tick = (now: number) => {
      if (stateRef.current !== "playing") return

      timeRef.current += Math.min(100, now - lastRef.current)
      lastRef.current = now

      const currentSteps = stepsRef.current

      while (nextRef.current < currentSteps.length) {
        const entry = currentSteps[nextRef.current]

        if (!entry || entry[0] > timeRef.current) break

        nextRef.current += 1
        entry[1]()
      }

      if (nextRef.current === currentSteps.length) {
        atEndRef.current = true
        rafRef.current = undefined
        updateState("done")

        return
      }

      rafRef.current = requestAnimationFrame(tick)
    }

    rafRef.current = requestAnimationFrame(tick)
  }, [disconnectObserver, stopRaf, updateState])

  const toggle = useCallback(() => {
    userInteractedRef.current = true
    disconnectObserver()

    if (stateRef.current === "playing") {
      stopRaf()
      updateState("paused")

      return
    }

    if (stateRef.current === "done" || atEndRef.current || stepsRef.current.length === 0) {
      clearMail()
      stepsRef.current = buildRef.current().toSorted((a, b) => a[0] - b[0])
      nextRef.current = 0
      timeRef.current = 0
    }

    startPlayback()
  }, [clearMail, disconnectObserver, startPlayback, stopRaf, updateState])

  const jumpTo = useCallback(
    (timeMs: number, atEnd: boolean) => {
      userInteractedRef.current = true
      disconnectObserver()
      stopRaf()
      clearMail()

      if (stepsRef.current.length === 0) {
        stepsRef.current = buildRef.current().toSorted((a, b) => a[0] - b[0])
      }

      timeRef.current = timeMs

      const found = stepsRef.current.findIndex((entry) => entry[0] >= timeMs)

      nextRef.current = found === -1 ? stepsRef.current.length : found
      atEndRef.current = atEnd
      updateState(atEnd && hasPlayedRef.current ? "done" : "new")
    },
    [clearMail, disconnectObserver, stopRaf, updateState],
  )

  useEffect(() => {
    const section = sectionRef.current

    if (!section) return

    const media = window.matchMedia("(prefers-reduced-motion: reduce)")

    const onMotionChange = () => {
      if (!media.matches) return

      disconnectObserver()
      stopRaf()
      clearMail()

      if (stateRef.current === "playing") updateState("paused")
    }

    media.addEventListener("change", onMotionChange)

    if (!media.matches && !userInteractedRef.current && !preInteractionRef.current?.()) {
      stepsRef.current = buildRef.current().toSorted((a, b) => a[0] - b[0])
      nextRef.current = 0
      timeRef.current = 0

      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting) && !userInteractedRef.current && !media.matches) {
            startPlayback()
          }
        },
        { rootMargin: "-35% 0px" },
      )

      observer.observe(section)
      observerRef.current = observer
    }

    return () => {
      media.removeEventListener("change", onMotionChange)
      disconnectObserver()
      stopRaf()
      clearMail()
    }
  }, [clearMail, disconnectObserver, sectionRef, startPlayback, stopRaf, updateState])

  return { hydrated, state, toggle, jumpTo }
}
