import { useCallback, useRef, useState, type KeyboardEvent } from "react"

import { repository } from "../footer"
import { CopyLine, CurlCommand } from "./Install"
import { launchMail, triggerGreet, triggerHop, useScene, type SceneEvent } from "./scene"
import { MakerMark, MakerTile, SceneControl, SendIcon, harnessNames, type HarnessId } from "./Sprite"

type BlockState = "on" | "bare"

interface PlainBlockSpec {
  readonly kind: "plain"
  readonly row: number
  readonly col: number
}

interface AgentBlockSpec {
  readonly kind: "agent"
  readonly who: HarnessId
  readonly row: number
  readonly col: number
  readonly delay: string
}

type BlockSpec = PlainBlockSpec | AgentBlockSpec

const vBlocks: readonly BlockSpec[] = [
  { kind: "plain", row: 1, col: 1 },
  { kind: "agent", who: "pi", row: 1, col: 2, delay: "-0.7s" },
  { kind: "agent", who: "grok", row: 1, col: 5, delay: "-0.4s" },
  { kind: "plain", row: 1, col: 6 },
  { kind: "plain", row: 2, col: 1 },
  { kind: "plain", row: 2, col: 2 },
  { kind: "plain", row: 2, col: 5 },
  { kind: "plain", row: 2, col: 6 },
  { kind: "plain", row: 3, col: 2 },
  { kind: "agent", who: "antigravity", row: 3, col: 3, delay: "-0.3s" },
  { kind: "plain", row: 3, col: 4 },
  { kind: "agent", who: "opencode", row: 3, col: 5, delay: "-0.7s" },
  { kind: "plain", row: 4, col: 2 },
  { kind: "plain", row: 4, col: 3 },
  { kind: "plain", row: 4, col: 4 },
  { kind: "plain", row: 4, col: 5 },
  { kind: "plain", row: 5, col: 3 },
  { kind: "agent", who: "claude", row: 5, col: 4, delay: "-0.9s" },
]

const promptText = "Checkout takes 5 seconds. Make it fast."
const fanOrder = [14, 16, 13, 15, 10, 9, 12, 11, 8, 6, 5, 7, 4, 2, 1, 3, 0] as const

const peerPasses = [
  [17, 9],
  [9, 1],
  [1, 2],
  [2, 11],
  [11, 9],
  [9, 17],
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

const makeStates = (state: BlockState): BlockState[] => vBlocks.map(() => state)

export const FirstSection = () => {
  const sectionRef = useRef<HTMLElement>(null)
  const blockRefs = useRef<(HTMLElement | null)[]>([])
  const [states, setStates] = useState<BlockState[]>(() => makeStates("on"))
  const [focusedIndex, setFocusedIndex] = useState(17)
  const [typedText, setTypedText] = useState(promptText)
  const [showCaret, setShowCaret] = useState(false)
  const [fieldEmpty, setFieldEmpty] = useState(false)

  const setBlockState = useCallback((index: number, nextState: BlockState) => {
    setStates((current) => current.map((item, position) => (position === index ? nextState : item)))
  }, [])

  const buildTimeline = useCallback((): readonly SceneEvent[] => {
    for (const node of blockRefs.current) {
      node?.classList.remove("greet", "hop")
    }

    setStates(makeStates("bare"))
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

    events.push(
      [
        2200,
        () => {
          setTypedText(promptText)
          setShowCaret(false)
          setBlockState(17, "on")
        },
      ],
      [2680, () => triggerGreet(blockRefs.current[17] ?? null)],
    )

    fanOrder.forEach((targetIndex, orderIndex) => {
      events.push(
        [
          2800 + orderIndex * 110,
          () => launchMail(blockRefs.current[17] ?? null, blockRefs.current[targetIndex] ?? null),
        ],
        [3360 + orderIndex * 110, () => setBlockState(targetIndex, "on")],
      )

      if (vBlocks[targetIndex]?.kind === "agent") {
        events.push([3860 + orderIndex * 110, () => triggerGreet(blockRefs.current[targetIndex] ?? null)])
      }
    })

    peerPasses.forEach(([fromIndex, toIndex], passIndex) => {
      const time = 6200 + passIndex * 1050

      events.push(
        [time, () => launchMail(blockRefs.current[fromIndex] ?? null, blockRefs.current[toIndex] ?? null)],
        [time + 580, () => triggerHop(blockRefs.current[toIndex] ?? null)],
      )
    })

    events.push([13200, () => {}])

    return events
  }, [setBlockState])

  const { hydrated, state, toggle } = useScene({ sectionRef, buildTimeline })

  const onBlockKeyDown = (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    const delta = directions.get(event.key)
    const spec = vBlocks[index]

    if (!delta || !spec) return

    event.preventDefault()

    const best = vBlocks
      .flatMap((other, otherIndex) => {
        if (other.kind !== "agent") return []

        const along = (other.row - spec.row) * delta[0] + (other.col - spec.col) * delta[1]

        if (along <= 0) return []

        const off = Math.abs((other.row - spec.row) * delta[1]) + Math.abs((other.col - spec.col) * delta[0])

        return [{ index: otherIndex, score: off * 9 + along }]
      })
      .toSorted((a, b) => a.score - b.score)[0]

    if (!best) return

    setFocusedIndex(best.index)
    blockRefs.current[best.index]?.focus()
  }

  return (
    <section ref={sectionRef} className={sceneClass[state]} data-scene="start">
      <div className="lead">
        <h1>The open source alternative to Claude and Cursor{"\u00a0"}Projects.</h1>
        <p className="sub">Local first. Works with the coding agents you already{"\u00a0"}have.</p>
        <p className="intro">
          Talk to one agent. It plans the work and starts others:{" "}
          <span className="name">
            <MakerTile who="claude" />
            Claude Code
          </span>
          ,{" "}
          <span className="name">
            <MakerTile who="grok" />
            Grok Build
          </span>
          ,{" "}
          <span className="name">
            <MakerTile who="pi" />
            Pi
          </span>
          ,{" "}
          <span className="name">
            <MakerTile who="antigravity" />
            Antigravity
          </span>{" "}
          or{" "}
          <span className="name">
            <MakerTile who="opencode" />
            OpenCode
          </span>
          . They write to each other until the job is done. The project stays on your own computers, with no Vibest
          account and no Vibest cloud.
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
        <div
          className="v"
          role="group"
          aria-label="The Vibest mark: 18 blocks, carrying the five coding agents Vibest runs"
        >
          {vBlocks.map((spec, index) => {
            const blockState = states[index] ?? "on"
            const gridArea = `${spec.row} / ${spec.col}`

            if (spec.kind === "plain") {
              return (
                <div
                  key={gridArea}
                  ref={(node) => {
                    blockRefs.current[index] = node
                  }}
                  className="block plain"
                  data-state={blockState}
                  style={{ gridArea }}
                />
              )
            }

            return (
              <button
                key={gridArea}
                ref={(node) => {
                  blockRefs.current[index] = node
                }}
                type="button"
                className={spec.who === "antigravity" ? "block agent is-light" : "block agent"}
                data-who={spec.who}
                data-state={blockState}
                style={{ gridArea, "--d": spec.delay }}
                tabIndex={focusedIndex === index ? 0 : -1}
                aria-label={harnessNames[spec.who]}
                onClick={() => triggerGreet(blockRefs.current[index] ?? null)}
                onKeyDown={(event) => onBlockKeyDown(index, event)}
              >
                <MakerMark who={spec.who} />
                <span>{harnessNames[spec.who]}</span>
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
