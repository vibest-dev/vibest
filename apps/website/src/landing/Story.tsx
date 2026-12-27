import { useEffect, useRef, useState } from "react"

import { curve, type Box } from "./graph"
import { Install } from "./Install"
import { cameras, edges, floors, hands, machine, panes, world, type Edge, type Moment, type Pane } from "./scene"
import { Terminal } from "./Terminal"

export const Story = () => {
  const stage = useRef<HTMLDivElement>(null)
  const steps = useRef<(HTMLDivElement | null)[]>([])
  const handTimer = useRef(0)
  const handCount = useRef(-1)
  const [beat, setBeat] = useState(0)
  const [view, setView] = useState({ width: 1440, height: 836 })
  const [seconds, setSeconds] = useState(0)
  const [handIndex, setHandIndex] = useState(-1)
  const [moving, setMoving] = useState(false)

  const narrow = view.width < 720
  const progress = [seconds, handIndex, Number.POSITIVE_INFINITY]

  const shown = (moment: Moment) =>
    beat > moment.beat || (beat === moment.beat && (progress[moment.beat] ?? 0) >= moment.at)

  const box = (id: string): Box => {
    const pane = panes.find((candidate) => candidate.id === id)!

    return narrow && beat < 2 && pane.narrow ? pane.narrow : pane.wide
  }

  const path = (edge: Edge) => curve(box(edge.from), box(edge.to), edge.sides)

  const target = cameras[narrow ? "narrow" : "wide"][beat]!

  const area = narrow
    ? { x: 0, y: 0, w: view.width, h: view.height * 0.54 }
    : beat === 2
      ? { x: 0, y: 0, w: view.width, h: view.height * 0.74 }
      : { x: view.width * 0.38, y: 0, w: view.width * 0.62, h: view.height }

  const scale = Math.min(area.w / target.w, area.h / target.h, 1.25)

  const camera = {
    transform: `translate(${area.x + (area.w - target.w * scale) / 2 - target.x * scale}px, ${area.y + (area.h - target.h * scale) / 2 - target.y * scale}px) scale(${scale})`,
    width: `${world.w}px`,
    height: `${world.h}px`,
  }

  const place = (pane: Pane) => {
    const { x, y, w, h } = box(pane.id)

    return { transform: `translate(${x}px, ${y}px)`, width: `${w}px`, height: `${h}px` }
  }

  const visibleEdges = edges.filter(shown)

  const visibleFloors = floors.filter(
    (floor) => shown(floor) && floor.x > target.x + 150 && floor.x < target.x + target.w - 150,
  )

  const idle = moving && beat !== 1 ? visibleEdges.filter((edge) => edge.pulse !== "none") : []

  const current = hands[handIndex]

  const handEdge =
    moving && beat === 1 && current
      ? edges.find(
          (candidate) =>
            (candidate.from === current.from && candidate.to === current.to) ||
            (candidate.from === current.to && candidate.to === current.from),
        )
      : undefined

  const hand =
    handEdge && current ? { key: handIndex, path: path(handEdge), back: handEdge.from !== current.from } : undefined

  useEffect(() => {
    if (hand === undefined) return undefined

    const timer = window.setTimeout(() => {
      const element = stage.current?.querySelector(".carried animateMotion")

      if (!(element instanceof SVGAnimationElement)) return

      element.parentElement?.setAttribute("opacity", "1")
      element.beginElement()
    }, 1100)

    return () => window.clearTimeout(timer)
  }, [hand?.key])

  useEffect(() => {
    if (beat !== 1 || !moving || handCount.current >= hands.length) return

    handCount.current = 0
    setHandIndex(0)
    window.clearInterval(handTimer.current)
    handTimer.current = window.setInterval(() => {
      handCount.current += 1
      setHandIndex(handCount.current)

      if (handCount.current >= hands.length) window.clearInterval(handTimer.current)
    }, 3000)
  }, [beat, moving])

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches

    const resize = new ResizeObserver(([entry]) => {
      if (entry) setView({ width: entry.contentRect.width, height: entry.contentRect.height })
    })

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setBeat(Number(entry.target.getAttribute("data-beat")))
        }
      },
      { rootMargin: "-50% 0px -50% 0px" },
    )

    const visibility = new IntersectionObserver(([entry]) => {
      const svg = stage.current?.querySelector("svg")

      if (entry?.isIntersecting) svg?.unpauseAnimations()
      else svg?.pauseAnimations()
    })

    const clock = { seconds: 0, timer: 0 }

    if (stage.current) resize.observe(stage.current)

    for (const step of steps.current) if (step) observer.observe(step)

    if (reduced) {
      setSeconds(Number.POSITIVE_INFINITY)
      handCount.current = hands.length
      setHandIndex(hands.length)
    } else {
      setMoving(true)
      clock.timer = window.setInterval(() => {
        clock.seconds += 0.1
        setSeconds(clock.seconds)

        if (clock.seconds > 7) window.clearInterval(clock.timer)
      }, 100)

      if (stage.current) visibility.observe(stage.current)
    }

    return () => {
      window.clearInterval(clock.timer)
      window.clearInterval(handTimer.current)
      resize.disconnect()
      observer.disconnect()
      visibility.disconnect()
    }
  }, [])

  return (
    <section className={narrow ? "story narrow" : "story"}>
      <div ref={stage} className={beat === 2 ? "stage far" : "stage"} data-beat={beat}>
        <div className="world" style={camera} aria-hidden="true">
          <div
            className={beat === 2 ? "machine on" : "machine"}
            style={{
              transform: `translate(${machine.x}px, ${machine.y}px)`,
              width: `${machine.w}px`,
              height: `${machine.h}px`,
            }}
          >
            <p>
              <strong>{machine.name}</strong> {machine.note}
            </p>
          </div>
          <svg className="links" viewBox={`0 0 ${world.w} ${world.h}`} width={world.w} height={world.h}>
            {visibleEdges.map((edge) => (
              <path
                key={`${edge.from}-${edge.to}`}
                className={`link ${edge.kind}${beat === 1 && edge.beat === 2 ? " quiet" : ""}`}
                d={path(edge)}
                pathLength="1"
              />
            ))}
            {idle.map((edge, index) => (
              <g key={`idle-${edge.from}-${edge.to}`}>
                {edge.pulse !== "back" && (
                  <circle className="pulse" r="5">
                    <animateMotion
                      path={path(edge)}
                      dur="2.8s"
                      begin={`-${(index * 0.37) % 2.8}s`}
                      repeatCount="indefinite"
                    />
                  </circle>
                )}
                {edge.pulse !== "forward" && (
                  <circle className="pulse" r="5">
                    <animateMotion
                      path={path(edge)}
                      dur="2.8s"
                      begin={`-${(index * 0.37 + 1.4) % 2.8}s`}
                      repeatCount="indefinite"
                      keyPoints="1;0"
                      keyTimes="0;1"
                      calcMode="linear"
                    />
                  </circle>
                )}
              </g>
            ))}
            {hand && (
              <circle key={`hand-${hand.key}`} className="pulse carried" r="8" opacity="0">
                <animateMotion
                  path={hand.path}
                  dur="1.5s"
                  begin="indefinite"
                  fill="freeze"
                  keyPoints={hand.back ? "1;0" : "0;1"}
                  keyTimes="0;1"
                  calcMode="linear"
                />
              </circle>
            )}
          </svg>
          {visibleFloors.map((floor) => (
            <p key={floor.name} className="floor" style={{ transform: `translate(${floor.x}px, ${floor.y}px)` }}>
              <strong>{floor.name}</strong> {floor.role}
            </p>
          ))}
          {panes.filter(shown).map((pane) => (
            <div
              key={pane.id}
              className={`slot${pane.id === "lead" ? " lead" : ""}${beat === 1 && pane.beat === 2 ? " dim" : ""}`}
              style={place(pane)}
            >
              <Terminal pane={pane} rows={pane.rows.filter(shown)} />
            </div>
          ))}
        </div>
        <div className="captions">
          <div className={beat === 0 ? "caption hero-caption on" : "caption hero-caption"} inert={beat !== 0}>
            <h1>Type vibest. Your agent brings the&nbsp;others.</h1>
            <p className="lede">
              You talk to one coding agent. It starts the others on Claude Code, Pi, OpenCode, Grok Build and
              Antigravity, each in its own terminal of the runtime you already use, and they report back.
            </p>
            <div className="actions">
              <Install />
              <a className="docs-link" href="/getting-started">
                Read the docs
              </a>
            </div>
          </div>
          <div className={beat === 1 ? "caption on" : "caption"} inert={beat !== 1}>
            <h2>One team, start to finish.</h2>
            <p>
              The plan goes to the build, the build to the review, and the review reports to the agent you talked to.
              Each hand-off is a message along a link the agents made themselves.
            </p>
          </div>
          <div className={beat === 2 ? "caption wide-caption on" : "caption wide-caption"} inert={beat !== 2}>
            <h2>Then every team at once.</h2>
            <p>
              A pair, a swarm, a hub with its own helpers, a release pipeline, and two teams in a second environment.
              Links run between teams too, so peers settle details without going through you.
            </p>
          </div>
        </div>
      </div>
      <div className="steps">
        {[0, 1, 2].map((index) => (
          <div
            key={index}
            ref={(element) => {
              steps.current[index] = element
            }}
            className="step"
            data-beat={index}
          />
        ))}
      </div>
    </section>
  )
}
