import { useEffect, useRef, useState } from "react"

import { prefersReducedMotion } from "./scene"
import type { HarnessId } from "./Sprite"

interface EndBlockSpec {
  readonly who: HarnessId
  readonly stay: boolean
  readonly gridArea: string
  readonly delay: string
}

const endBlocks: readonly EndBlockSpec[] = [
  { who: "pi", stay: false, gridArea: "1 / 1", delay: "0s" },
  { who: "claude", stay: true, gridArea: "1 / 2", delay: "-0.7s" },
  { who: "claude", stay: false, gridArea: "1 / 5", delay: "-0.4s" },
  { who: "antigravity", stay: false, gridArea: "1 / 6", delay: "-0.1s" },
  { who: "opencode", stay: false, gridArea: "2 / 1", delay: "-0.8s" },
  { who: "grok", stay: false, gridArea: "2 / 2", delay: "-0.5s" },
  { who: "opencode", stay: false, gridArea: "2 / 5", delay: "-0.2s" },
  { who: "pi", stay: true, gridArea: "2 / 6", delay: "-0.9s" },
  { who: "antigravity", stay: false, gridArea: "3 / 2", delay: "-0.6s" },
  { who: "pi", stay: false, gridArea: "3 / 3", delay: "-0.3s" },
  { who: "grok", stay: true, gridArea: "3 / 4", delay: "0s" },
  { who: "claude", stay: false, gridArea: "3 / 5", delay: "-0.7s" },
  { who: "grok", stay: false, gridArea: "4 / 2", delay: "-0.4s" },
  { who: "opencode", stay: false, gridArea: "4 / 3", delay: "-0.1s" },
  { who: "pi", stay: true, gridArea: "4 / 4", delay: "-0.8s" },
  { who: "antigravity", stay: false, gridArea: "4 / 5", delay: "-0.5s" },
  { who: "grok", stay: false, gridArea: "5 / 3", delay: "-0.2s" },
  { who: "claude", stay: false, gridArea: "5 / 4", delay: "-0.9s" },
]

export const EndSection = () => {
  const [lit, setLit] = useState<readonly boolean[]>(() => endBlocks.map((block) => block.stay))
  const timersRef = useRef(new Map<number, number>())

  useEffect(
    () => () => {
      for (const timer of timersRef.current.values()) {
        window.clearTimeout(timer)
      }

      timersRef.current.clear()
    },
    [],
  )

  const onEnter = (index: number) => {
    if (prefersReducedMotion()) return

    const pending = timersRef.current.get(index)

    if (pending !== undefined) {
      window.clearTimeout(pending)
      timersRef.current.delete(index)
    }

    setLit((current) => current.map((value, position) => (position === index ? true : value)))
  }

  const onLeave = (index: number, stay: boolean) => {
    if (prefersReducedMotion() || stay) return

    const pending = timersRef.current.get(index)

    if (pending !== undefined) window.clearTimeout(pending)

    const timer = window.setTimeout(() => {
      timersRef.current.delete(index)
      setLit((current) => current.map((value, position) => (position === index ? false : value)))
    }, 500)

    timersRef.current.set(index, timer)
  }

  return (
    <section className="wrap end">
      <div className="lead">
        <h2>
          Agents come and{"\u00a0"}go.
          <br />
          The project stays.
        </h2>
      </div>
      <div className="v" aria-hidden="true">
        {endBlocks.map((block, index) => (
          <div
            key={block.gridArea}
            className="block"
            data-who={block.who}
            data-state={lit[index] ? "on" : "gone"}
            data-stay={block.stay ? "" : undefined}
            style={{ gridArea: block.gridArea, "--d": block.delay }}
            onPointerEnter={() => onEnter(index)}
            onPointerLeave={() => onLeave(index, block.stay)}
          >
            <svg aria-hidden="true">
              <use href={`#${block.who}`} />
            </svg>
          </div>
        ))}
        <div className="pane paper">
          <h3>Notes</h3>
          <p>Prices are in cents.</p>
          <p>Ask me before you add a package.</p>
          <p>Cart and payment are done.</p>
        </div>
      </div>
    </section>
  )
}
