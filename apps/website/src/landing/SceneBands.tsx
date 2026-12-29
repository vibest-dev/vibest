import { useCallback, useEffect, useRef, useState } from "react"

import { Footer } from "../footer"
import { MailLayer, SceneControl, useScenePlayer, type SceneAction, type SendMailFn } from "./scene-player"
import { endStayIndices, machineGroups, notesBlocks, vBlocks, type BlockState } from "./v-data"

export const TalkBand = () => {
  const [fromPips, setFromPips] = useState(1)
  const [toPips, setToPips] = useState(1)
  const [askShut, setAskShut] = useState(false)
  const [answerShut, setAnswerShut] = useState(false)

  const sectionRef = useRef<HTMLElement>(null)
  const fromRef = useRef<HTMLDivElement>(null)
  const toRef = useRef<HTMLDivElement>(null)

  const build = useCallback((sendMail: SendMailFn): readonly SceneAction[] => {
    setAskShut(true)
    setAnswerShut(true)
    setFromPips(0)
    setToPips(0)

    return [
      { at: 300, run: () => setAskShut(false) },
      { at: 2300, run: () => sendMail(fromRef.current, toRef.current, 700) },
      { at: 3000, run: () => setToPips(1) },
      { at: 3600, run: () => setAnswerShut(false) },
      { at: 5200, run: () => sendMail(toRef.current, fromRef.current, 700) },
      { at: 5900, run: () => setFromPips(1) },
      { at: 6600, run: () => {} },
    ]
  }, [])

  const restoreEnd = useCallback(() => {
    setAskShut(false)
    setAnswerShut(false)
    setFromPips(1)
    setToPips(1)
  }, [])

  const { playback, mails, removeMail, toggleControl, stateClass } = useScenePlayer({
    observeRef: sectionRef,
    mailHostRef: sectionRef,
    build,
    restoreEnd,
  })

  return (
    <section ref={sectionRef} className={stateClass ? `band talk ${stateClass}` : "band talk"} data-scene="talk">
      <div ref={fromRef} className="panel from on-claude" style={{ "--m": fromPips }}>
        <i className="pips" aria-hidden="true" />
        <h2>They write to each{"\u00a0"}other.</h2>
        <p>Whichever coding agent each one runs.</p>
        <div className="who">
          <svg aria-hidden="true">
            <use href="#v-claude" />
          </svg>
          <b>Cart</b> Claude Code
        </div>
        <SceneControl playback={playback} onToggle={toggleControl} />
      </div>

      <div className="words on-white">
        <p className={askShut ? "say shut" : "say"}>
          The cart sends the stock now.
          <br />
          Don’t ask again.
        </p>
        <p className={answerShut ? "say right shut" : "say right"}>Taken out. One request less.</p>
      </div>

      <div ref={toRef} className="panel to on-opencode" style={{ "--m": toPips }}>
        <i className="pips" aria-hidden="true" />
        <div className="who">
          <svg aria-hidden="true">
            <use href="#v-opencode" />
          </svg>
          <b>Checkout page</b> OpenCode
        </div>
      </div>

      <MailLayer mails={mails} onDone={removeMail} />
    </section>
  )
}

export const LimitBand = () => {
  const [beforeState, setBeforeState] = useState<BlockState>("rest")
  const [beforePips, setBeforePips] = useState(0)
  const [afterState, setAfterState] = useState<BlockState>("on")
  const [afterPips, setAfterPips] = useState(3)
  const [worksShut, setWorksShut] = useState(false)
  const [testsShut, setTestsShut] = useState(false)
  const [limitHidden, setLimitHidden] = useState(false)
  const [commandHidden, setCommandHidden] = useState(false)

  const sectionRef = useRef<HTMLElement>(null)
  const beforeRef = useRef<HTMLDivElement>(null)
  const afterRef = useRef<HTMLDivElement>(null)

  const build = useCallback((sendMail: SendMailFn): readonly SceneAction[] => {
    setBeforeState("on")
    setBeforePips(3)
    setAfterState("bare")
    setAfterPips(0)
    setWorksShut(true)
    setTestsShut(true)
    setLimitHidden(true)
    setCommandHidden(true)

    const steps: SceneAction[] = [
      { at: 400, run: () => setWorksShut(false) },
      {
        at: 2200,
        run: () => {
          setBeforeState("rest")
          setLimitHidden(false)
        },
      },
      { at: 3800, run: () => setCommandHidden(false) },
    ]

    for (const index of [0, 1, 2]) {
      steps.push(
        {
          at: 5000 + index * 220,
          run: () => {
            sendMail(beforeRef.current, afterRef.current, 700)
            setBeforePips(2 - index)
          },
        },
        {
          at: 5700 + index * 220,
          run: () => setAfterPips(index + 1),
        },
      )
    }

    steps.push(
      { at: 5700, run: () => setAfterState("on") },
      { at: 6800, run: () => setTestsShut(false) },
      { at: 8200, run: () => {} },
    )

    return steps
  }, [])

  const restoreEnd = useCallback(() => {
    setBeforeState("rest")
    setBeforePips(0)
    setAfterState("on")
    setAfterPips(3)
    setWorksShut(false)
    setTestsShut(false)
    setLimitHidden(false)
    setCommandHidden(false)
  }, [])

  const { playback, mails, removeMail, toggleControl, stateClass } = useScenePlayer({
    observeRef: sectionRef,
    mailHostRef: sectionRef,
    build,
    restoreEnd,
  })

  return (
    <section
      ref={sectionRef}
      className={stateClass ? `band limit on-black ${stateClass}` : "band limit on-black"}
      data-scene="limit"
    >
      <div className="head">
        <h2>
          One hits its limit. Another{"\u00a0"}takes{"\u00a0"}over.
        </h2>
        <p>
          A running task can move to a different coding agent without losing its messages or changing its working
          folder.
        </p>
        <SceneControl playback={playback} onToggle={toggleControl} />
      </div>

      <div
        ref={beforeRef}
        className="block"
        data-who="claude"
        data-state={beforeState}
        data-part="before"
        style={{ "--m": beforePips }}
      >
        <svg aria-hidden="true">
          <use href="#v-claude" />
        </svg>
        <span>
          Payment<small>Claude Code</small>
        </span>
        <i aria-hidden="true" />
      </div>

      <p className={worksShut ? "say on-white shut" : "say on-white"}>Payment works. Two tests are left.</p>

      <div className="turn">
        <p className={limitHidden ? "hide" : undefined}>Usage limit reached.</p>
        <p className={commandHidden ? "hide" : undefined}>
          <code>
            vibest handoff ses_7f3a <span>--harness pi</span>
          </code>
        </p>
      </div>

      <div
        ref={afterRef}
        className="block"
        data-who="pi"
        data-state={afterState}
        style={{ "--m": afterPips }}
        data-part="after"
      >
        <svg aria-hidden="true">
          <use href="#v-pi" />
        </svg>
        <span>
          Payment<small>Pi</small>
        </span>
        <i aria-hidden="true" />
      </div>

      <p className={testsShut ? "say on-white shut" : "say on-white"}>
        I have the messages and the changes. I’ll write the tests.
      </p>

      <MailLayer mails={mails} onDone={removeMail} />
    </section>
  )
}

export const NotesBand = () => {
  const [goneStates, setGoneStates] = useState<readonly BlockState[]>(() => notesBlocks.map(() => "gone"))
  const [visibleLines, setVisibleLines] = useState(3)
  const [ruleLit, setRuleLit] = useState(true)
  const [nextPips, setNextPips] = useState(0)
  const [saysShut, setSaysShut] = useState(false)

  const sectionRef = useRef<HTMLElement>(null)
  const blockRefs = useRef<(HTMLDivElement | null)[]>([])
  const lineRefs = useRef<(HTMLParagraphElement | null)[]>([])
  const ruleRef = useRef<HTMLElement>(null)
  const nextRef = useRef<HTMLDivElement>(null)

  const build = useCallback((sendMail: SendMailFn): readonly SceneAction[] => {
    setGoneStates(notesBlocks.map(() => "on"))
    setVisibleLines(0)
    setRuleLit(false)
    setNextPips(0)
    setSaysShut(true)

    const steps: SceneAction[] = []

    for (const index of [0, 1, 2]) {
      steps.push(
        {
          at: 500 + index * 700,
          run: () => sendMail(blockRefs.current[index * 2 + 1] ?? null, lineRefs.current[index] ?? null, 450),
        },
        {
          at: 900 + index * 700,
          run: () => setVisibleLines(index + 1),
        },
      )
    }

    for (let index = 0; index < notesBlocks.length; index += 1) {
      const targetIndex = index

      steps.push({
        at: 3000 + targetIndex * 130,
        run: () =>
          setGoneStates((previous) =>
            previous.map((state, currentIndex) => (currentIndex === targetIndex ? "gone" : state)),
          ),
      })
    }

    steps.push(
      { at: 4900, run: () => sendMail(ruleRef.current, nextRef.current, 700) },
      { at: 5000, run: () => setRuleLit(true) },
      { at: 5600, run: () => setNextPips(1) },
      { at: 6400, run: () => setSaysShut(false) },
      { at: 7600, run: () => {} },
    )

    return steps
  }, [])

  const restoreEnd = useCallback(() => {
    setGoneStates(notesBlocks.map(() => "gone"))
    setVisibleLines(3)
    setRuleLit(true)
    setNextPips(0)
    setSaysShut(false)
  }, [])

  const { playback, mails, removeMail, toggleControl, stateClass } = useScenePlayer({
    observeRef: sectionRef,
    mailHostRef: sectionRef,
    build,
    restoreEnd,
  })

  return (
    <section ref={sectionRef} className={stateClass ? `band notes ${stateClass}` : "band notes"} data-scene="notes">
      <div className="gone" aria-hidden="true">
        {notesBlocks.map((block, index) => (
          <div
            key={`${block.who}-${block.delay}`}
            ref={(element) => {
              blockRefs.current[index] = element
            }}
            className="block"
            data-who={block.who}
            data-state={goneStates[index] ?? "gone"}
            style={{ "--d": block.delay }}
          >
            <svg aria-hidden="true">
              <use href={`#v-${block.who}`} />
            </svg>
            <i aria-hidden="true" />
          </div>
        ))}
      </div>

      <div className="paper on-white">
        <h3>Notes</h3>
        <p
          ref={(element) => {
            lineRefs.current[0] = element
          }}
          className={visibleLines >= 1 ? undefined : "hide"}
        >
          Prices are in cents.
        </p>
        <p
          ref={(element) => {
            lineRefs.current[1] = element
          }}
          className={visibleLines >= 2 ? undefined : "hide"}
        >
          <mark ref={ruleRef} className={ruleLit ? "lit" : "dim"}>
            Ask me before you add a package.
          </mark>
        </p>
        <p
          ref={(element) => {
            lineRefs.current[2] = element
          }}
          className={visibleLines >= 3 ? undefined : "hide"}
        >
          Cart and payment are done.
        </p>
      </div>

      <div ref={nextRef} className="panel next on-grok" style={{ "--m": nextPips }}>
        <i className="pips" aria-hidden="true" />
        <h2>The next agent already{"\u00a0"}knows.</h2>
        <p>The project keeps your rules, notes and issues.</p>
        <div className="who">
          <svg aria-hidden="true">
            <use href="#v-grok" />
          </svg>
          <b>Slow phone</b> Grok Build
        </div>
        <p className={saysShut ? "say on-white shut" : "say on-white"}>I’ll ask you before I add a package.</p>
        <SceneControl playback={playback} onToggle={toggleControl} />
      </div>

      <MailLayer mails={mails} onDone={removeMail} />
    </section>
  )
}

const machinePasses: readonly (readonly [number, number])[] = [
  [0, 2],
  [4, 1],
  [3, 0],
  [2, 3],
  [1, 4],
]

export const MachinesBand = () => {
  const [pips, setPips] = useState<readonly number[]>([1, 1, 1, 1, 1])

  const sectionRef = useRef<HTMLElement>(null)
  const blockRefs = useRef<(HTMLDivElement | null)[]>([])

  const build = useCallback((sendMail: SendMailFn): readonly SceneAction[] => {
    setPips([0, 0, 0, 0, 0])

    const steps: SceneAction[] = []

    for (const [passIndex, [from, to]] of machinePasses.entries()) {
      const at = 600 + passIndex * 1000

      steps.push(
        { at, run: () => sendMail(blockRefs.current[from] ?? null, blockRefs.current[to] ?? null) },
        {
          at: at + 520,
          run: () =>
            setPips((previous) => previous.map((count, index) => (index === to ? Math.min(4, count + 1) : count))),
        },
      )
    }

    steps.push({ at: 6000, run: () => {} })

    return steps
  }, [])

  const restoreEnd = useCallback(() => {
    setPips([1, 1, 1, 1, 1])
  }, [])

  const { playback, mails, removeMail, toggleControl, stateClass } = useScenePlayer({
    observeRef: sectionRef,
    mailHostRef: sectionRef,
    build,
    restoreEnd,
  })

  return (
    <section
      ref={sectionRef}
      className={stateClass ? `band machines on-antigravity ${stateClass}` : "band machines on-antigravity"}
      data-scene="machines"
    >
      <div className="lead">
        <h2>Put your other machines to{"\u00a0"}work.</h2>
        <p>
          In a Git project, agents can also run on your other machines. Close the window and the agents keep working.
        </p>
        <p>Add a machine once, then your agent can use it:</p>
        <div className="line">
          <code>
            vibest environment add linux-box <span>--ssh me@linux-box</span>
          </code>
        </div>
        <SceneControl playback={playback} onToggle={toggleControl} />
      </div>

      <ul className="places">
        {machineGroups.map((group) => (
          <li key={group.label}>
            {group.blocks.map((block) => (
              <div
                key={block.name}
                ref={(element) => {
                  blockRefs.current[block.index] = element
                }}
                className="block"
                data-who={block.who}
                data-state="on"
                style={{ "--m": pips[block.index] ?? 1 }}
              >
                <svg aria-hidden="true">
                  <use href={`#v-${block.who}`} />
                </svg>
                <span>{block.name}</span>
                <i aria-hidden="true" />
              </div>
            ))}
            <b>{group.label}</b>
          </li>
        ))}
      </ul>

      <MailLayer mails={mails} onDone={removeMail} />
    </section>
  )
}

const createEndVStates = (): readonly BlockState[] =>
  vBlocks.map((_, index) => (endStayIndices.has(index) ? "on" : "gone"))

export const EndBand = () => {
  const [states, setStates] = useState<readonly BlockState[]>(createEndVStates)

  const sectionRef = useRef<HTMLElement>(null)
  const vRef = useRef<HTMLDivElement>(null)
  const leaveTimersRef = useRef<Map<number, number>>(new Map())

  const setBlockState = useCallback((index: number, nextState: BlockState) => {
    setStates((previous) => previous.map((state, currentIndex) => (currentIndex === index ? nextState : state)))
  }, [])

  const build = useCallback((): readonly SceneAction[] => {
    setStates(vBlocks.map(() => "gone"))

    const steps: SceneAction[] = []

    for (let index = 0; index < vBlocks.length; index += 1) {
      const targetIndex = index
      const startAt = 300 + ((targetIndex * 7) % 18) * 230

      steps.push(
        { at: startAt, run: () => setBlockState(targetIndex, "on") },
        {
          at: startAt + 1300,
          run: () => {
            if (!endStayIndices.has(targetIndex)) setBlockState(targetIndex, "gone")
          },
        },
      )
    }

    return steps
  }, [setBlockState])

  const restoreEnd = useCallback(() => {
    setStates(createEndVStates())
  }, [])

  const { playback, toggleControl, stateClass } = useScenePlayer({
    observeRef: sectionRef,
    mailHostRef: vRef,
    build,
    restoreEnd,
  })

  useEffect(
    () => () => {
      for (const timer of leaveTimersRef.current.values()) {
        window.clearTimeout(timer)
      }

      leaveTimersRef.current.clear()
    },
    [],
  )

  const handlePointerEnter = (index: number) => {
    const existing = leaveTimersRef.current.get(index)

    if (existing !== undefined) {
      window.clearTimeout(existing)
      leaveTimersRef.current.delete(index)
    }

    setBlockState(index, "on")
  }

  const handlePointerLeave = (index: number) => {
    const existing = leaveTimersRef.current.get(index)

    if (existing !== undefined) window.clearTimeout(existing)

    const timer = window.setTimeout(() => {
      leaveTimersRef.current.delete(index)
      setBlockState(index, endStayIndices.has(index) ? "on" : "gone")
    }, 500)

    leaveTimersRef.current.set(index, timer)
  }

  return (
    <section ref={sectionRef} className={stateClass ? `end on-black ${stateClass}` : "end on-black"} data-scene="end">
      <div className="band">
        <div className="lead">
          <h2>
            Agents come and{"\u00a0"}go.
            <br />
            The project stays.
          </h2>
          <SceneControl playback={playback} onToggle={toggleControl} />
        </div>

        <div ref={vRef} className="v" aria-hidden="true">
          {vBlocks.map((definition, index) => (
            <div
              key={`${definition.row}/${definition.col}`}
              className="block"
              data-who={definition.who}
              data-state={states[index] ?? "gone"}
              data-stay={endStayIndices.has(index) ? "" : undefined}
              style={{ gridArea: `${definition.row}/${definition.col}`, "--d": definition.delay }}
              onPointerEnter={() => handlePointerEnter(index)}
              onPointerLeave={() => handlePointerLeave(index)}
            >
              <svg aria-hidden="true">
                <use href={`#v-${definition.who}`} />
              </svg>
              <i aria-hidden="true" />
            </div>
          ))}
          <div className="paper on-white">
            <h3>Notes</h3>
            <p>Prices are in cents.</p>
            <p>Ask me before you add a package.</p>
            <p>Cart and payment are done.</p>
          </div>
        </div>
      </div>

      <Footer />
    </section>
  )
}
