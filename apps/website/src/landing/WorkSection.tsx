import { useCallback, useRef } from "react"

import { launchMail, triggerHop, useScene, type SceneEvent } from "./scene"
import { HarnessTile, SceneControl, SendIcon, WorkingStatus, type HarnessId } from "./Sprite"

const emptyCells = [
  "1/1",
  "1/2",
  "1/5",
  "1/6",
  "2/1",
  "2/2",
  "2/5",
  "2/6",
  "3/2",
  "3/3",
  "3/4",
  "3/5",
  "4/2",
  "4/3",
  "4/4",
  "4/5",
  "5/3",
  "5/4",
] as const

type MapNodeName = "main" | "speed" | "cart" | "next" | "page" | "review"

interface MapBlockSpec {
  readonly name: MapNodeName
  readonly who: HarnessId
  readonly on: string
  readonly rest: string
  readonly gridArea: string
  readonly labelClass: "right" | "left" | "over" | "under"
  readonly label: string
  readonly delays?: {
    readonly "--w2"?: string
    readonly "--w3"?: string
    readonly "--w4"?: string
    readonly "--w5"?: string
    readonly "--w6"?: string
  }
}

const mapBlocks: readonly MapBlockSpec[] = [
  {
    name: "main",
    who: "claude",
    on: "1 2 3 4 5 6",
    rest: "",
    gridArea: "5 / 4",
    labelClass: "right",
    label: "Fast checkout",
  },
  {
    name: "speed",
    who: "pi",
    on: "2",
    rest: "3 4 5 6",
    gridArea: "1 / 1",
    labelClass: "over",
    label: "Speed test",
    delays: { "--w2": "1.5s", "--w3": "1.1s" },
  },
  {
    name: "cart",
    who: "claude",
    on: "2 3",
    rest: "",
    gridArea: "1 / 2",
    labelClass: "right",
    label: "Cart",
    delays: { "--w2": "2s", "--w4": "3.3s" },
  },
  {
    name: "next",
    who: "grok",
    on: "4 5",
    rest: "6",
    gridArea: "1 / 2",
    labelClass: "right",
    label: "Cart",
    delays: { "--w4": "3.6s", "--w6": "0.8s" },
  },
  {
    name: "page",
    who: "opencode",
    on: "2 3 4",
    rest: "5 6",
    gridArea: "2 / 5",
    labelClass: "left",
    label: "Checkout page",
    delays: { "--w2": "2.5s" },
  },
  {
    name: "review",
    who: "pi",
    on: "5",
    rest: "6",
    gridArea: "2 / 6",
    labelClass: "under",
    label: "Review",
    delays: { "--w5": "0.9s", "--w6": "0.8s" },
  },
]

const steps = [
  {
    value: "1",
    title: "You say what you want",
    body: "One sentence to one agent, in your own words.",
  },
  {
    value: "2",
    title: "It starts the others",
    body: "It writes an issue for each part and starts an agent on it, in a worktree of its own. Say “Claude Code writes, Pi reviews”, or let your agent choose.",
  },
  {
    value: "3",
    title: "They write to each other",
    body: "Your agent connects them. The one that finds the cause tells the next, and you copy nothing.",
  },
  {
    value: "4",
    title: "Another takes over",
    body: "Cart reaches its usage limit. Your agent hands the task to a different coding agent, with its messages and its folder.",
  },
  {
    value: "5",
    title: "One checks another’s change",
    body: "A reviewer reads the change and reports what is wrong with it.",
  },
  {
    value: "6",
    title: "You get a summary",
    body: "What was done, and the branches to look at and merge.",
  },
] as const

const turns = [0, 3000, 8000, 14000, 20000, 26000] as const

const posts: readonly (readonly [number, number, MapNodeName, MapNodeName])[] = [
  [1, 900, "main", "speed"],
  [1, 1400, "main", "cart"],
  [1, 1900, "main", "page"],
  [2, 300, "speed", "cart"],
  [2, 2800, "cart", "page"],
  [4, 300, "main", "review"],
  [4, 1200, "review", "next"],
  [4, 2700, "next", "review"],
  [5, 100, "next", "main"],
  [5, 400, "page", "main"],
]

const sceneClass = {
  new: "wrap work",
  playing: "wrap work playing",
  paused: "wrap work paused",
  done: "wrap work",
} as const

export const WorkSection = () => {
  const sectionRef = useRef<HTMLElement>(null)
  const inputRefs = useRef<(HTMLInputElement | null)[]>([])
  const nodeRefs = useRef<Partial<Record<MapNodeName, HTMLDivElement | null>>>({})

  const hasPreInteraction = useCallback(
    () => inputRefs.current.some((input, index) => index > 0 && Boolean(input?.checked)),
    [],
  )

  const buildTimeline = useCallback((): readonly SceneEvent[] => {
    const stepEvents: SceneEvent[] = turns.map((time, index) => [
      time,
      () => {
        const input = inputRefs.current[index]

        if (input) input.checked = true
      },
    ])

    const mailEvents: SceneEvent[] = posts.flatMap(([turnIndex, offset, from, to]) => {
      const start = (turns[turnIndex] ?? 0) + offset

      return [
        [start, () => launchMail(nodeRefs.current[from] ?? null, nodeRefs.current[to] ?? null)],
        [start + 580, () => triggerHop(nodeRefs.current[to] ?? null)],
      ]
    })

    return [...stepEvents, ...mailEvents, [turns[5] + 2600, () => {}]]
  }, [])

  const { hydrated, state, toggle, jumpTo } = useScene({
    sectionRef,
    buildTimeline,
    hasPreInteraction,
  })

  return (
    <section ref={sectionRef} className={sceneClass[state]} id="example" data-scene="work">
      <div className="head">
        <h2>You say one sentence. This{"\u00a0"}is what follows.</h2>
      </div>
      <div className="run">
        <div className="tell">
          <p>
            The checkout of a shop is slow. In the V, an agent at work is in colour, and one that is done is grey. Go
            through it step by step, or let it play.
          </p>
          <SceneControl hydrated={hydrated} state={state} onClick={toggle} />
        </div>
        <div className="beside">
          <div
            className="v map"
            role="img"
            aria-label="The agents of the example as blocks of the V: in colour while they work, grey when they are done."
          >
            {emptyCells.map((area) => (
              <i key={area} style={{ gridArea: area }} />
            ))}
            {mapBlocks.map((block) => (
              <div
                key={block.name}
                ref={(node) => {
                  nodeRefs.current[block.name] = node
                }}
                className="block"
                data-name={block.name}
                data-who={block.who}
                data-on={block.on}
                data-rest={block.rest}
                style={{ gridArea: block.gridArea, ...block.delays }}
              >
                <svg aria-hidden="true">
                  <use href={`#${block.who}`} />
                </svg>
                <b className={block.labelClass}>{block.label}</b>
              </div>
            ))}
          </div>
          <fieldset className="steps" aria-label="Steps of the example">
            {steps.map((step, index) => (
              <label key={step.value}>
                <input
                  ref={(node) => {
                    inputRefs.current[index] = node
                  }}
                  type="radio"
                  name="step"
                  value={step.value}
                  defaultChecked={index === 0}
                  onChange={() => jumpTo(turns[index] ?? 0, index === steps.length - 1)}
                />
                <i>{step.value}</i>
                <b>{step.title}</b>
                <span>{step.body}</span>
              </label>
            ))}
          </fieldset>
        </div>
        <div className="window">
          <ul className="group">
            <li className="row project">
              <span className="letters">SP</span>
              <b>shop</b>
              <svg className="icon" aria-hidden="true">
                <use href="#open" />
              </svg>
            </li>
            <li className="row" data-new="">
              <HarnessTile who="claude" />
              <b>Fast checkout</b>
            </li>
          </ul>

          <div className="view" data-step="1">
            <div className="pane talk">
              <header className="bar">
                <HarnessTile who="claude" />
                <b>Fast checkout</b>
                <span>Claude Code</span>
                <WorkingStatus />
              </header>
              <div className="chat">
                <p className="ask come">Checkout takes 5 seconds. Make it fast.</p>
              </div>
              <div className="field empty" aria-hidden="true">
                <SendIcon />
              </div>
            </div>
            <div className="pane side">
              <header className="bar tabs">
                <b className="on">Agents</b>
                <b>Issues</b>
              </header>
              <p className="none">No agents yet.</p>
            </div>
          </div>

          <div className="view" data-step="2">
            <div className="pane talk">
              <header className="bar">
                <HarnessTile who="claude" />
                <b>Fast checkout</b>
                <span>Claude Code</span>
                <WorkingStatus />
              </header>
              <div className="chat">
                <p className="ask">Checkout takes 5 seconds. Make it fast.</p>
                <div className="said come" style={{ "--at": "0.3s" }}>
                  <HarnessTile who="claude" />
                  <p>I’ll have the slow part found first. The cart and the page can be done side by side.</p>
                </div>
                <p className="code come" style={{ "--at": "1.1s" }}>
                  <code>
                    {"vibest issue create "}
                    <span>&apos;One stock request&apos;</span>
                  </code>
                </p>
                <p className="code come" style={{ "--at": "1.6s" }}>
                  <code>
                    {"vibest run --issue 2 "}
                    <span>--harness claude</span> <span>--title Cart</span>{" "}
                    <span>-- &apos;Ask for the stock once&apos;</span>
                  </code>
                </p>
              </div>
              <div className="field empty" aria-hidden="true">
                <SendIcon />
              </div>
            </div>
            <div className="pane side">
              <header className="bar tabs">
                <b className="on">Agents</b>
                <b>Issues</b>
              </header>
              <ul>
                <li className="mate come" style={{ "--at": "1.5s" }}>
                  <HarnessTile who="pi" />
                  <b>Speed test</b>
                  <WorkingStatus />
                  <span>I-1 Find what is slow</span>
                </li>
                <li className="mate come" style={{ "--at": "2s" }}>
                  <HarnessTile who="claude" />
                  <b>Cart</b>
                  <WorkingStatus />
                  <span>I-2 One stock request</span>
                </li>
                <li className="mate come" style={{ "--at": "2.5s" }}>
                  <HarnessTile who="opencode" />
                  <b>Checkout page</b>
                  <WorkingStatus />
                  <span>I-3 Show the page first</span>
                </li>
              </ul>
            </div>
          </div>

          <div className="view" data-step="3">
            <div className="pane talk">
              <header className="bar">
                <HarnessTile who="claude" />
                <b>Cart</b>
                <span>Claude Code</span>
                <WorkingStatus />
              </header>
              <div className="chat">
                <article className="card come" style={{ "--at": "0.9s" }}>
                  <header>
                    <HarnessTile who="pi" />
                    <b>Speed test</b> <span>to Cart</span>
                  </header>
                  <p>Every item asks for the stock on its own. That takes four of the five seconds.</p>
                </article>
                <div className="said come" style={{ "--at": "2.2s" }}>
                  <HarnessTile who="claude" />
                  <p>I’ll ask once for the whole cart.</p>
                </div>
                <article className="card come" style={{ "--at": "3.4s" }}>
                  <header>
                    <HarnessTile who="claude" />
                    <b>Cart</b> <span>to Checkout page</span>
                  </header>
                  <p>The cart sends the stock now. Don’t ask again.</p>
                </article>
              </div>
              <div className="field empty" aria-hidden="true">
                <SendIcon />
              </div>
            </div>
            <div className="pane side">
              <header className="bar tabs">
                <b className="on">Agents</b>
                <b>Issues</b>
              </header>
              <ul>
                <li className="mate">
                  <HarnessTile who="pi" />
                  <b>Speed test</b>
                  <em className="idle">Idle</em>
                  <span>I-1 Find what is slow</span>
                </li>
                <li className="mate">
                  <HarnessTile who="claude" />
                  <b>Cart</b>
                  <WorkingStatus />
                  <span>I-2 One stock request</span>
                </li>
                <li className="mate">
                  <HarnessTile who="opencode" />
                  <b>Checkout page</b>
                  <WorkingStatus />
                  <span>I-3 Show the page first</span>
                </li>
              </ul>
            </div>
          </div>

          <div className="view" data-step="4">
            <div className="pane talk">
              <header className="bar">
                <span className="swap">
                  <span className="was" style={{ "--at": "3.4s" }}>
                    <HarnessTile who="claude" />
                  </span>
                  <span className="come" style={{ "--at": "3.4s" }}>
                    <HarnessTile who="grok" />
                  </span>
                </span>
                <b>Cart</b>
                <span className="swap">
                  <span className="was" style={{ "--at": "3.4s" }}>
                    Claude Code
                  </span>
                  <span className="come" style={{ "--at": "3.4s" }}>
                    Grok Build
                  </span>
                </span>
                <WorkingStatus />
              </header>
              <div className="chat">
                <div className="said come" style={{ "--at": "0.2s" }}>
                  <HarnessTile who="claude" />
                  <p>One request works. Two tests are left.</p>
                </div>
                <p className="blocked come" style={{ "--at": "1.2s" }}>
                  Usage limit reached.
                </p>
                <p className="code come" style={{ "--at": "2.3s" }}>
                  <code>
                    {"vibest handoff ses_7f3a "}
                    <span>--harness grok</span>
                  </code>
                </p>
                <div className="said come" style={{ "--at": "3.6s" }}>
                  <HarnessTile who="grok" />
                  <p>I have the messages and the changes. I’ll write the tests.</p>
                </div>
              </div>
              <div className="field empty" aria-hidden="true">
                <SendIcon />
              </div>
            </div>
            <div className="pane side">
              <header className="bar tabs">
                <b className="on">Agents</b>
                <b>Issues</b>
              </header>
              <ul>
                <li className="mate">
                  <HarnessTile who="pi" />
                  <b>Speed test</b>
                  <em className="idle">Idle</em>
                  <span>I-1 Find what is slow</span>
                </li>
                <li className="mate">
                  <span className="swap">
                    <span className="was" style={{ "--at": "3.4s" }}>
                      <HarnessTile who="claude" />
                    </span>
                    <span className="come" style={{ "--at": "3.4s" }}>
                      <HarnessTile who="grok" />
                    </span>
                  </span>
                  <b>Cart</b>
                  <WorkingStatus />
                  <span>I-2 One stock request</span>
                </li>
                <li className="mate">
                  <HarnessTile who="opencode" />
                  <b>Checkout page</b>
                  <WorkingStatus />
                  <span>I-3 Show the page first</span>
                </li>
              </ul>
            </div>
          </div>

          <div className="view" data-step="5">
            <div className="pane talk">
              <header className="bar">
                <HarnessTile who="pi" />
                <b>Review</b>
                <span>Pi</span>
                <WorkingStatus />
              </header>
              <div className="chat">
                <article className="card come" style={{ "--at": "0.2s" }}>
                  <header>
                    <HarnessTile who="claude" />
                    <b>Fast checkout</b> <span>to Review</span>
                  </header>
                  <p>Read what Cart has changed. Look for what it breaks.</p>
                </article>
                <article className="card come" style={{ "--at": "1.7s" }}>
                  <header>
                    <HarnessTile who="pi" />
                    <b>Review</b> <span>to Cart</span>
                  </header>
                  <p>An empty cart still asks for the stock.</p>
                </article>
                <article className="card come" style={{ "--at": "3.2s" }}>
                  <header>
                    <HarnessTile who="grok" />
                    <b>Cart</b> <span>to Review</span>
                  </header>
                  <p>Fixed. There is a test for it now.</p>
                </article>
              </div>
              <div className="field empty" aria-hidden="true">
                <SendIcon />
              </div>
            </div>
            <div className="pane side">
              <header className="bar tabs">
                <b className="on">Agents</b>
                <b>Issues</b>
              </header>
              <ul>
                <li className="mate">
                  <HarnessTile who="pi" />
                  <b>Speed test</b>
                  <em className="idle">Idle</em>
                  <span>I-1 Find what is slow</span>
                </li>
                <li className="mate">
                  <HarnessTile who="grok" />
                  <b>Cart</b>
                  <WorkingStatus />
                  <span>I-2 One stock request</span>
                </li>
                <li className="mate">
                  <HarnessTile who="opencode" />
                  <b>Checkout page</b>
                  <em className="idle">Idle</em>
                  <span>I-3 Show the page first</span>
                </li>
                <li className="mate come" style={{ "--at": "0s" }}>
                  <HarnessTile who="pi" />
                  <b>Review</b>
                  <WorkingStatus />
                  <span>I-2 One stock request</span>
                </li>
              </ul>
            </div>
          </div>

          <div className="view" data-step="6">
            <div className="pane talk">
              <header className="bar">
                <HarnessTile who="claude" />
                <b>Fast checkout</b>
                <span>Claude Code</span>
              </header>
              <div className="chat">
                <p className="ask">Checkout takes 5 seconds. Make it fast.</p>
                <div className="said come" style={{ "--at": "0.3s" }}>
                  <HarnessTile who="claude" />
                  <p>
                    Checkout opens in under a second now. The cart asks for the stock once, and the page no longer waits
                    for the delivery times.
                  </p>
                </div>
                <ul className="branches come" style={{ "--at": "1.1s" }}>
                  <li>
                    <code>fix/one-stock-request</code>
                    <span>Cart, checked by Review</span>
                  </li>
                  <li>
                    <code>fix/show-page-first</code>
                    <span>Checkout page</span>
                  </li>
                </ul>
                <div className="said come" style={{ "--at": "1.9s" }}>
                  <HarnessTile who="claude" />
                  <p>Have a look. Shall I merge them?</p>
                </div>
              </div>
              <div className="field empty" aria-hidden="true">
                <SendIcon />
              </div>
            </div>
            <div className="pane side">
              <header className="bar tabs">
                <b>Agents</b>
                <b className="on">Issues</b>
              </header>
              <ul>
                <li className="issue">
                  <span>I-1</span>
                  <b>Find what is slow</b>
                  <em className="idle">Done</em>
                </li>
                <li className="issue">
                  <span>I-2</span>
                  <b>One stock request</b>
                  <em className="idle">In review</em>
                </li>
                <li className="issue">
                  <span>I-3</span>
                  <b>Show the page first</b>
                  <em className="idle">In review</em>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
