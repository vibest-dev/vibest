import { useCallback, useEffect, useRef, useState, type RefObject } from "react"

export type PlaybackState = "playing" | "paused" | "done"

export interface SceneAction {
  readonly at: number
  readonly run: () => void
}

export interface MailFlight {
  readonly id: number
  readonly x0: number
  readonly y0: number
  readonly x1: number
  readonly y1: number
  readonly ms: number
}

export type SendMailFn = (from: Element | null, to: Element | null, ms?: number) => void

interface EngineRef {
  steps: readonly SceneAction[]
  next: number
  time: number
  last: number
  playback: PlaybackState
  frameId: number
  mailId: number
}

interface UseScenePlayerOptions {
  readonly observeRef: RefObject<HTMLElement | null>
  readonly mailHostRef: RefObject<HTMLElement | null>
  readonly build: (sendMail: SendMailFn) => readonly SceneAction[]
  readonly restoreEnd: () => void
}

const controlLabels: Readonly<Record<PlaybackState, string>> = {
  playing: "Pause",
  paused: "Play",
  done: "Play again",
}

const stateClasses: Readonly<Record<PlaybackState, string>> = {
  playing: "playing",
  paused: "paused",
  done: "",
}

export const useScenePlayer = ({ observeRef, mailHostRef, build, restoreEnd }: UseScenePlayerOptions) => {
  const [playback, setPlayback] = useState<PlaybackState | null>(null)
  const [mails, setMails] = useState<readonly MailFlight[]>([])

  const callbacksRef = useRef({ build, restoreEnd })

  callbacksRef.current = { build, restoreEnd }

  const engineRef = useRef<EngineRef>({
    steps: [],
    next: 0,
    time: 0,
    last: 0,
    playback: "done",
    frameId: 0,
    mailId: 0,
  })

  const stopFrame = useCallback(() => {
    const engine = engineRef.current

    if (engine.frameId !== 0) {
      cancelAnimationFrame(engine.frameId)
      engine.frameId = 0
    }
  }, [])

  const sendMail: SendMailFn = useCallback(
    (from, to, ms = 550) => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return

      const host = mailHostRef.current

      if (!host || !from || !to) return

      const origin = host.getBoundingClientRect()
      const fromRect = from.getBoundingClientRect()
      const toRect = to.getBoundingClientRect()

      engineRef.current.mailId += 1

      const flight: MailFlight = {
        id: engineRef.current.mailId,
        x0: fromRect.x - origin.x + fromRect.width / 2,
        y0: fromRect.y - origin.y + fromRect.height / 2,
        x1: toRect.x - origin.x + toRect.width / 2,
        y1: toRect.y - origin.y + toRect.height / 2,
        ms,
      }

      setMails((previous) => [...previous, flight])
    },
    [mailHostRef],
  )

  const removeMail = useCallback((mailId: number) => {
    setMails((previous) => previous.filter((mail) => mail.id !== mailId))
  }, [])

  const startLoop = useCallback(() => {
    const engine = engineRef.current

    stopFrame()
    engine.playback = "playing"
    engine.last = performance.now()
    setPlayback("playing")

    const tick = (now: number) => {
      if (engine.playback !== "playing") return

      engine.time += Math.min(100, now - engine.last)
      engine.last = now

      while (engine.next < engine.steps.length) {
        const step = engine.steps[engine.next]

        if (!step || step.at > engine.time) break

        step.run()
        engine.next += 1
      }

      if (engine.next >= engine.steps.length) {
        engine.playback = "done"
        engine.frameId = 0
        setPlayback("done")

        return
      }

      engine.frameId = requestAnimationFrame(tick)
    }

    engine.frameId = requestAnimationFrame(tick)
  }, [stopFrame])

  useEffect(() => {
    const engine = engineRef.current
    const element = observeRef.current
    const media = window.matchMedia("(prefers-reduced-motion: reduce)")

    let observer: IntersectionObserver | undefined

    engine.playback = "done"
    setPlayback("done")

    if (!media.matches && element) {
      engine.steps = callbacksRef.current.build(sendMail).toSorted((left, right) => left.at - right.at)
      engine.next = 0
      engine.time = 0

      observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry?.isIntersecting) return

          observer?.disconnect()
          startLoop()
        },
        { rootMargin: "-35% 0px" },
      )

      observer.observe(element)
    }

    const onReducedChange = (event: MediaQueryListEvent) => {
      if (!event.matches) return

      observer?.disconnect()
      stopFrame()
      engine.playback = "done"
      setMails([])
      callbacksRef.current.restoreEnd()
      setPlayback("done")
    }

    media.addEventListener("change", onReducedChange)

    return () => {
      media.removeEventListener("change", onReducedChange)
      observer?.disconnect()
      stopFrame()
    }
  }, [observeRef, sendMail, startLoop, stopFrame])

  const toggleControl = useCallback(() => {
    const engine = engineRef.current

    if (engine.playback === "playing") {
      stopFrame()
      engine.playback = "paused"
      setPlayback("paused")

      return
    }

    if (engine.playback === "done") {
      setMails([])
      engine.steps = callbacksRef.current.build(sendMail).toSorted((left, right) => left.at - right.at)
      engine.next = 0
      engine.time = 0
    }

    startLoop()
  }, [sendMail, startLoop, stopFrame])

  const stateClass = playback ? stateClasses[playback] : ""

  return { playback, mails, removeMail, toggleControl, stateClass }
}

export const SceneControl = ({
  playback,
  onToggle,
}: {
  readonly playback: PlaybackState | null
  readonly onToggle: () => void
}) => (
  <button type="button" className="control" onClick={onToggle}>
    {playback && (
      <>
        <svg viewBox="0 0 14 14" aria-hidden="true">
          <path d={playback === "playing" ? "M2 1h3.5v12H2zM8.500 1H12v12H8.500z" : "M2 1l11 6-11 6z"} />
        </svg>
        {controlLabels[playback]}
      </>
    )}
  </button>
)

export const MailLayer = ({
  mails,
  onDone,
}: {
  readonly mails: readonly MailFlight[]
  readonly onDone: (id: number) => void
}) => (
  <>
    {mails.map((mail) => (
      <i
        key={mail.id}
        className="mail"
        aria-hidden="true"
        style={{
          "--x0": `${mail.x0}px`,
          "--y0": `${mail.y0}px`,
          "--x1": `${mail.x1}px`,
          "--y1": `${mail.y1}px`,
          "--t": `${mail.ms}ms`,
        }}
        onAnimationEnd={() => onDone(mail.id)}
      />
    ))}
  </>
)
