import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react"

import { repository } from "../footer"
import { CopyLine, CurlCommand } from "./Install"
import { launchMail, prefersReducedMotion, triggerHop, useScene, type SceneEvent } from "./scene"
import { HarnessTile, SceneControl, SendIcon, harnessNames, harnessOrder, type HarnessId } from "./Sprite"

type BlockState = "on" | "rest" | "gone" | "bare"

interface BlockSpec {
  readonly who: HarnessId
  readonly row: number
  readonly col: number
  readonly delay: string
  readonly label: string
}

interface BlockItem {
  readonly who: HarnessId
  readonly state: BlockState
  readonly announcedWho: HarnessId
}

const initialBlocks: readonly BlockSpec[] = [
  { who: "pi", row: 1, col: 1, delay: "0s", label: "Speed test" },
  { who: "claude", row: 1, col: 2, delay: "-0.7s", label: "Cart" },
  { who: "claude", row: 1, col: 5, delay: "-0.4s", label: "Payment" },
  { who: "antigravity", row: 1, col: 6, delay: "-0.1s", label: "Help pages" },
  { who: "opencode", row: 2, col: 1, delay: "-0.8s", label: "Load test" },
  { who: "grok", row: 2, col: 2, delay: "-0.5s", label: "Catalog" },
  { who: "opencode", row: 2, col: 5, delay: "-0.2s", label: "Checkout page" },
  { who: "pi", row: 2, col: 6, delay: "-0.9s", label: "Review" },
  { who: "antigravity", row: 3, col: 2, delay: "-0.6s", label: "Plant photos" },
  { who: "pi", row: 3, col: 3, delay: "-0.3s", label: "Stock levels" },
  { who: "grok", row: 3, col: 4, delay: "0s", label: "Order emails" },
  { who: "claude", row: 3, col: 5, delay: "-0.7s", label: "Delivery day" },
  { who: "grok", row: 4, col: 2, delay: "-0.4s", label: "Buy a plant" },
  { who: "opencode", row: 4, col: 3, delay: "-0.1s", label: "Price list" },
  { who: "pi", row: 4, col: 4, delay: "-0.8s", label: "Receipts" },
  { who: "antigravity", row: 4, col: 5, delay: "-0.5s", label: "Search" },
  { who: "grok", row: 5, col: 3, delay: "-0.2s", label: "Discounts" },
  { who: "claude", row: 5, col: 4, delay: "-0.9s", label: "Fast checkout" },
]

const promptText = "Checkout takes 5 seconds. Make it fast."
const fanOrder = [14, 16, 13, 15, 10, 9, 12, 11, 8, 6, 5, 7, 4, 2, 1, 3, 0] as const

const peerPasses = [
  [1, 5],
  [6, 11],
  [9, 10],
  [3, 7],
  [14, 15],
  [8, 12],
  [5, 4],
  [11, 10],
  [13, 9],
  [2, 3],
] as const

const directions = new Map<string, readonly [number, number]>([
  ["ArrowUp", [-1, 0]],
  ["ArrowDown", [1, 0]],
  ["ArrowLeft", [0, -1]],
  ["ArrowRight", [0, 1]],
])

const sceneClass = {
  new: "wrap first",
  playing: "wrap first playing",
  paused: "wrap first paused",
  done: "wrap first",
} as const

const makeInitialState = (state: BlockState): BlockItem[] =>
  initialBlocks.map((block) => ({ who: block.who, state, announcedWho: block.who }))

export const FirstSection = () => {
  const sectionRef = useRef<HTMLElement>(null)
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([])
  const handoverTimersRef = useRef(new Map<number, number>())
  const [blocks, setBlocks] = useState<BlockItem[]>(() => makeInitialState("on"))
  const [focusedIndex, setFocusedIndex] = useState(17)
  const [typedText, setTypedText] = useState(promptText)
  const [showCaret, setShowCaret] = useState(false)
  const [fieldEmpty, setFieldEmpty] = useState(false)

  const clearHandoverTimers = useCallback(() => {
    for (const timer of handoverTimersRef.current.values()) {
      window.clearTimeout(timer)
    }

    handoverTimersRef.current.clear()
  }, [])

  useEffect(() => clearHandoverTimers, [clearHandoverTimers])

  const setBlock = useCallback((index: number, nextState: BlockState, nextWho?: HarnessId) => {
    setBlocks((current) =>
      current.map((item, position) => {
        if (position !== index) return item

        const who = nextWho ?? item.who

        return { who, state: nextState, announcedWho: who }
      }),
    )
  }, [])

  const buildTimeline = useCallback((): readonly SceneEvent[] => {
    clearHandoverTimers()
    setBlocks(makeInitialState("bare"))
    setFieldEmpty(true)
    setTypedText("")
    setShowCaret(true)

    const events: SceneEvent[] = [...promptText].map((_, index) => [
      600 + index * 34,
      () => {
        setFieldEmpty(false)
        setTypedText(promptText.slice(0, index + 1))
        setShowCaret(true)
      },
    ])

    events.push([
      2200,
      () => {
        setTypedText(promptText)
        setShowCaret(false)
        setBlock(17, "on")
      },
    ])

    fanOrder.forEach((targetIndex, orderIndex) => {
      events.push(
        [
          2800 + orderIndex * 110,
          () => launchMail(buttonRefs.current[17] ?? null, buttonRefs.current[targetIndex] ?? null),
        ],
        [3360 + orderIndex * 110, () => setBlock(targetIndex, "on")],
      )
    })

    peerPasses.forEach(([fromIndex, toIndex], passIndex) => {
      const time = 6000 + passIndex * 900

      events.push(
        [time, () => launchMail(buttonRefs.current[fromIndex] ?? null, buttonRefs.current[toIndex] ?? null)],
        [time + 580, () => triggerHop(buttonRefs.current[toIndex] ?? null)],
      )
    })

    events.push(
      [8000, () => setBlock(7, "rest")],
      [10000, () => setBlock(9, "gone")],
      [10900, () => setBlock(9, "on", "claude")],
      [13000, () => setBlock(7, "on")],
      [15200, () => {}],
    )

    return events
  }, [clearHandoverTimers, setBlock])

  const { hydrated, state, toggle } = useScene({ sectionRef, buildTimeline })

  const handOverBlock = (index: number) => {
    const current = blocks[index]
    const spec = initialBlocks[index]

    if (!current || !spec) return

    const near = initialBlocks.flatMap((other, otherIndex) => {
      const distance = Math.abs(spec.row - other.row) + Math.abs(spec.col - other.col)
      const neighbor = blocks[otherIndex]

      return distance === 1 && neighbor ? [neighbor.who] : []
    })

    const free = harnessOrder.filter((candidate) => candidate !== current.who)
    const distinct = free.filter((candidate) => !near.includes(candidate))
    const pool = distinct.length > 0 ? distinct : free
    const nextWho = pool[Math.floor(Math.random() * pool.length)] ?? free[0] ?? current.who
    const pending = handoverTimersRef.current.get(index)

    if (pending !== undefined) {
      window.clearTimeout(pending)
      handoverTimersRef.current.delete(index)
    }

    if (prefersReducedMotion()) {
      setBlock(index, "on", nextWho)

      return
    }

    setBlocks((items) =>
      items.map((item, position) => (position === index ? { ...item, state: "gone", announcedWho: nextWho } : item)),
    )

    const timer = window.setTimeout(() => {
      handoverTimersRef.current.delete(index)
      setBlock(index, "on", nextWho)
    }, 420)

    handoverTimersRef.current.set(index, timer)
  }

  const onBlockKeyDown = (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    const delta = directions.get(event.key)
    const spec = initialBlocks[index]

    if (!delta || !spec) return

    event.preventDefault()

    const best = initialBlocks
      .flatMap((other, otherIndex) => {
        const along = (other.row - spec.row) * delta[0] + (other.col - spec.col) * delta[1]

        if (along <= 0) return []

        const off = Math.abs((other.row - spec.row) * delta[1]) + Math.abs((other.col - spec.col) * delta[0])

        return [{ index: otherIndex, score: off * 9 + along }]
      })
      .toSorted((a, b) => a.score - b.score)[0]

    if (!best) return

    setFocusedIndex(best.index)
    buttonRefs.current[best.index]?.focus()
  }

  return (
    <section ref={sectionRef} className={sceneClass[state]} data-scene="start">
      <div className="lead">
        <h1>
          Run projects,
          <br />
          not sessions.
        </h1>
        <p>
          Vibest lets{" "}
          <span className="name">
            <HarnessTile who="claude" />
            Claude Code
          </span>
          ,{" "}
          <span className="name">
            <HarnessTile who="grok" />
            Grok Build
          </span>
          ,{" "}
          <span className="name">
            <HarnessTile who="pi" />
            Pi
          </span>
          ,{" "}
          <span className="name">
            <HarnessTile who="antigravity" />
            Antigravity
          </span>{" "}
          and{" "}
          <span className="name">
            <HarnessTile who="opencode" />
            OpenCode
          </span>{" "}
          work on one project together. You talk to one, it starts the others, and they write to each other. When they
          are done, you get one summary and the changes on branches you can check and merge.
        </p>
        <CopyLine variant="solid">
          <CurlCommand />
        </CopyLine>
        <p className="note">
          <span>
            Then run <code>vibest</code> in your project folder.
          </span>{" "}
          <a href={repository}>Read the code on GitHub</a>
        </p>
      </div>
      <div className="stage">
        <div className="v" role="group" aria-label="The Vibest mark: 18 blocks, an agent in each">
          {initialBlocks.map((spec, index) => {
            const item = blocks[index] ?? { who: spec.who, state: "on", announcedWho: spec.who }

            return (
              <button
                key={spec.label}
                ref={(node) => {
                  buttonRefs.current[index] = node
                }}
                type="button"
                className="block"
                data-who={item.who}
                data-state={item.state}
                style={{ gridArea: `${spec.row} / ${spec.col}`, "--d": spec.delay }}
                tabIndex={focusedIndex === index ? 0 : -1}
                aria-label={`${spec.label}, ${harnessNames[item.announcedWho]}. Hand over`}
                onClick={() => handOverBlock(index)}
                onKeyDown={(event) => onBlockKeyDown(index, event)}
              >
                <svg aria-hidden="true">
                  <use href={`#${item.who}`} />
                </svg>
                <span>{spec.label}</span>
              </button>
            )
          })}
        </div>
        <div className={fieldEmpty ? "field empty" : "field"} aria-hidden="true">
          <p className="you">
            {typedText}
            {showCaret ? <i /> : null}
          </p>
          <SendIcon />
        </div>
        <SceneControl hydrated={hydrated} state={state} onClick={toggle} />
      </div>
    </section>
  )
}
