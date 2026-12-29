import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react"

import { repository } from "../footer"
import { harnessNames, type Harness } from "./HarnessSprite"
import { InstallLine } from "./Install"
import { MailLayer, SceneControl, useScenePlayer, type SceneAction, type SendMailFn } from "./scene-player"
import { findNextBlock, pickReplacementHarness, vBlocks, type BlockState } from "./v-data"

interface VBlockRuntime {
  readonly who: Harness
  readonly state: BlockState
  readonly pips: number
}

const openingPrompt = "Checkout takes\n5 seconds.\nMake it fast."

const outwardsOrder = [14, 16, 13, 15, 10, 9, 12, 11, 8, 6, 5, 7, 4, 2, 1, 3, 0] as const

const startPasses: readonly (readonly [number, number])[] = [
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
]

const createEndBlocks = (): readonly VBlockRuntime[] =>
  vBlocks.map((block, index) => ({
    who: block.who,
    state: "on",
    pips: index === 17 ? 0 : 1,
  }))

const createBareBlocks = (): readonly VBlockRuntime[] =>
  vBlocks.map((block) => ({
    who: block.who,
    state: "bare",
    pips: 0,
  }))

export const FirstBand = () => {
  const [blocks, setBlocks] = useState<readonly VBlockRuntime[]>(createEndBlocks)
  const [youChars, setYouChars] = useState(openingPrompt.length)
  const [focusIndex, setFocusIndex] = useState(17)

  const sectionRef = useRef<HTMLElement>(null)
  const vRef = useRef<HTMLDivElement>(null)
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([])
  const handTimersRef = useRef<Map<number, number>>(new Map())

  const updateBlock = useCallback((index: number, patch: Partial<VBlockRuntime>) => {
    setBlocks((previous) =>
      previous.map((block, currentIndex) => (currentIndex === index ? { ...block, ...patch } : block)),
    )
  }, [])

  const incrementPip = useCallback((index: number) => {
    setBlocks((previous) =>
      previous.map((block, currentIndex) =>
        currentIndex === index ? { ...block, pips: Math.min(4, block.pips + 1) } : block,
      ),
    )
  }, [])

  const build = useCallback(
    (sendMail: SendMailFn): readonly SceneAction[] => {
      setBlocks(createBareBlocks())
      setYouChars(0)

      const steps: SceneAction[] = []

      for (let index = 0; index < openingPrompt.length; index += 1) {
        const chars = index + 1

        steps.push({ at: 600 + index * 34, run: () => setYouChars(chars) })
      }

      steps.push({ at: 2200, run: () => updateBlock(17, { state: "on" }) })

      for (const [orderIndex, blockIndex] of outwardsOrder.entries()) {
        steps.push(
          {
            at: 2800 + orderIndex * 110,
            run: () => sendMail(buttonRefs.current[17] ?? null, buttonRefs.current[blockIndex] ?? null, 600),
          },
          {
            at: 3360 + orderIndex * 110,
            run: () => updateBlock(blockIndex, { state: "on", pips: 1 }),
          },
        )
      }

      for (const [passIndex, [from, to]] of startPasses.entries()) {
        const at = 6000 + passIndex * 900

        steps.push(
          { at, run: () => sendMail(buttonRefs.current[from] ?? null, buttonRefs.current[to] ?? null) },
          { at: at + 520, run: () => incrementPip(to) },
        )
      }

      steps.push(
        { at: 8000, run: () => updateBlock(7, { state: "rest" }) },
        { at: 10000, run: () => updateBlock(9, { state: "gone" }) },
        { at: 10900, run: () => updateBlock(9, { state: "on", who: "claude" }) },
        { at: 13000, run: () => updateBlock(7, { state: "on" }) },
        { at: 15200, run: () => {} },
      )

      return steps
    },
    [incrementPip, updateBlock],
  )

  const restoreEnd = useCallback(() => {
    setBlocks(createEndBlocks())
    setYouChars(openingPrompt.length)
  }, [])

  const { playback, mails, removeMail, toggleControl, stateClass } = useScenePlayer({
    observeRef: sectionRef,
    mailHostRef: vRef,
    build,
    restoreEnd,
  })

  useEffect(
    () => () => {
      for (const timer of handTimersRef.current.values()) {
        window.clearTimeout(timer)
      }

      handTimersRef.current.clear()
    },
    [],
  )

  const handleHandover = (index: number) => {
    const existing = handTimersRef.current.get(index)

    if (existing !== undefined) window.clearTimeout(existing)

    const replacement = pickReplacementHarness(
      index,
      blocks.map((block) => block.who),
    )

    updateBlock(index, { state: "gone" })

    const delay = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 420

    const timer = window.setTimeout(() => {
      handTimersRef.current.delete(index)
      updateBlock(index, { state: "on", who: replacement })
    }, delay)

    handTimersRef.current.set(index, timer)
  }

  const handleKeyDown = (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    const target = findNextBlock(index, event.key)

    if (target === undefined) return

    event.preventDefault()
    setFocusIndex(target)
    buttonRefs.current[target]?.focus()
  }

  return (
    <section ref={sectionRef} className={stateClass ? `band first ${stateClass}` : "band first"} data-scene="start">
      <div className="lead">
        <h1>
          Run projects,
          <br />
          not sessions.
        </h1>
        <p>
          Vibest lets <mark className="on-claude">Claude Code</mark>, <mark className="on-grok">Grok Build</mark>,{" "}
          <mark className="on-pi">Pi</mark>, <mark className="on-antigravity">Antigravity</mark> and{" "}
          <mark className="on-opencode">OpenCode</mark> work on one project together. You talk to one, it starts the
          others, and they write to each other.
        </p>
        <InstallLine way="curl" />
        <p className="note">
          <span>
            Then run <code>vibest</code> in your project folder.
          </span>{" "}
          <a href={repository}>Read the code on GitHub</a>
        </p>
      </div>

      <div ref={vRef} className="v" role="group" aria-label="The Vibest mark: 18 blocks, an agent in each">
        {vBlocks.map((definition, index) => {
          const runtime = blocks[index]

          if (!runtime) return null

          return (
            <button
              key={`${definition.row}/${definition.col}`}
              ref={(element) => {
                buttonRefs.current[index] = element
              }}
              type="button"
              className="block"
              data-who={runtime.who}
              data-state={runtime.state}
              style={{
                gridArea: `${definition.row}/${definition.col}`,
                "--d": definition.delay,
                "--m": runtime.pips,
              }}
              tabIndex={index === focusIndex ? 0 : -1}
              aria-label={`${definition.name}, ${harnessNames[runtime.who]}. Hand over`}
              onClick={() => handleHandover(index)}
              onKeyDown={(event) => handleKeyDown(index, event)}
            >
              <svg aria-hidden="true">
                <use href={`#v-${runtime.who}`} />
              </svg>
              <span>{definition.name}</span>
              <i aria-hidden="true" />
            </button>
          )
        })}

        <div className="you" aria-hidden="true">
          {openingPrompt.slice(0, youChars)}
          <i />
          <u>{openingPrompt.slice(youChars)}</u>
        </div>

        <MailLayer mails={mails} onDone={removeMail} />
        <SceneControl playback={playback} onToggle={toggleControl} />
      </div>
    </section>
  )
}
