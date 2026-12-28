import { useEffect, useRef, useState } from "react"

import { Icon, Tile, type Harness } from "./icons"

type Status = "done" | "prog" | "todo"

interface AgentProps {
  readonly harness: Harness
  readonly name: string
  readonly issue: string
  readonly branch: string
  readonly status?: Status
  readonly state?: "Working" | "Idle"
  readonly step?: number
}

const programs = {
  claude: { name: "Claude Code", id: "claude" },
  pi: { name: "Pi", id: "pi" },
  grok: { name: "Grok Build", id: "grok" },
  antigravity: { name: "Antigravity", id: "agy" },
  opencode: { name: "OpenCode", id: "opencode" },
} as const

const Issue = ({ id, branch, status }: { readonly id: string; readonly branch: string; readonly status: Status }) => (
  <div>
    <span className="chip">
      <Icon name={`st-${status}`} className={`st-${status}`} />
      {id}
    </span>
    <span className="branch">{branch}</span>
  </div>
)

const Agent = ({ harness, name, issue, branch, status = "prog", state = "Working", step }: AgentProps) => (
  <li className={step === undefined ? "agent" : "agent step"} style={{ "--n": step }}>
    <div>
      <Tile of={harness} />
      <b>{name}</b>
      <em className={state === "Working" ? "s-work" : "s-idle"}>{state}</em>
    </div>
    <Issue id={issue} branch={branch} status={status} />
  </li>
)

const useScene = () => {
  const ref = useRef<HTMLDivElement>(null)
  const [stage, setStage] = useState("")

  useEffect(() => {
    const scene = ref.current

    if (!scene) return undefined

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return

        setStage("play")
        observer.disconnect()
      },
      { threshold: 0.35 },
    )

    const wait = () => {
      if (scene.getBoundingClientRect().top < window.innerHeight) return

      setStage("wait")
      observer.observe(scene)
    }

    window.addEventListener("scroll", wait, { once: true, passive: true })

    return () => {
      window.removeEventListener("scroll", wait)
      observer.disconnect()
    }
  }, [])

  return { ref, stage }
}

export const Talk = () => {
  const { ref, stage } = useScene()

  return (
    <section className="pane" id="talk">
      <div className="split">
        <h2>Talk to one agent. It starts the others.</h2>
        <p className="text">
          It gives them work, and they write to each other, whichever coding agent each one runs. Each has its own
          terminal, and you can open any of them and step in.
        </p>
      </div>
      <div className={`team ${stage}`} ref={ref}>
        <div className="talk">
          <p className="you">Checkout takes 5 seconds. Make it fast.</p>
          <p className="step" style={{ "--n": 1 }}>
            Three parts, so I start three agents: one for the cart, one for the page, one for the emails.
          </p>
          <p className="step" style={{ "--n": 8 }}>
            The cart and the page agree. The emails go out after the order now, so nobody waits for them.
          </p>
          <p className="step" style={{ "--n": 9 }}>
            I’ll tell you when all three are done.
          </p>
        </div>
        <ul className="agents">
          <Agent harness="claude" name="Cart" issue="I-1" branch="fix/cart-stock" step={2} />
          <Agent harness="opencode" name="Checkout page" issue="I-3" branch="feat/progress" step={3} />
          <Agent harness="grok" name="Order emails" issue="I-5" branch="fix/email-queue" step={4} />
          <li className="mail step" style={{ "--n": 5.6 }}>
            <Tile of="claude" />
            <div>
              <b>
                Cart <span>to Checkout page</span>
              </b>
              <p>The cart sends the stock along now. Don’t ask for it again.</p>
            </div>
          </li>
          <li className="mail step" style={{ "--n": 7 }}>
            <Tile of="opencode" />
            <div>
              <b>
                Checkout page <span>to Cart</span>
              </b>
              <p>Taken out. One request less.</p>
            </div>
          </li>
        </ul>
      </div>
    </section>
  )
}

const jobs = [
  {
    harness: "claude",
    job: "Write the checkout page",
    model: "Opus 5.6",
    run: "vibest run --harness claude --model opus --title 'Checkout page' -- '…'",
  },
  {
    harness: "pi",
    job: "Review the checkout page",
    model: "GPT-6.3 Astra",
    run: "vibest run --harness pi --model gpt-6.3-astra --title 'Review' -- '…'",
  },
  {
    harness: "grok",
    job: "Buy a plant like a customer",
    model: "Grok 4.7",
    run: "vibest run --harness grok --model grok-4.7 --title 'Buy a plant' -- '…'",
  },
  {
    harness: "antigravity",
    job: "Write the help pages",
    model: "Gemini Neon",
    run: "vibest run --harness agy --model gemini-4-neon-high --title 'Help pages' -- '…'",
  },
  {
    harness: "opencode",
    job: "Send ten orders at once",
    model: "Its own default",
    run: "vibest run --harness opencode --title 'Load test' -- '…'",
  },
] as const

export const Choose = () => {
  const [chosen, setChosen] = useState<(typeof jobs)[number]>(jobs[1])

  return (
    <section className="pane" id="choose">
      <div className="beside">
        <div>
          <h2>Choose the coding agent and the model for each job.</h2>
          <p className="text">
            Let Claude Code with Opus write and Pi with GPT Astra review. Then the code is read by a different model
            than the one that wrote it.
          </p>
          <p className="run">
            <span>You say it in words. Your agent runs:</span>
            <code>{chosen.run}</code>
          </p>
        </div>
        <fieldset className="pick" aria-label="Jobs">
          {jobs.map((each) => (
            <label key={each.harness}>
              <input type="radio" name="job" checked={chosen === each} onChange={() => setChosen(each)} />
              <Tile of={each.harness} />
              <b>{each.job}</b>
              <span className="prog">{programs[each.harness].name}</span>
              <span>{each.model}</span>
            </label>
          ))}
        </fieldset>
      </div>
    </section>
  )
}

export const Keep = () => (
  <section className="pane" id="keep">
    <div className="split">
      <h2>The next agent already knows.</h2>
      <p className="text">
        The project keeps your rules, notes and issues, so you don’t explain the same things again to every new agent.
      </p>
    </div>
    <div className="keep">
      <div>
        <h3>
          Rules<small>preferences.md</small>
        </h3>
        <ul>
          <li>Prices are in cents.</li>
          <li>Ask me before you add a package.</li>
          <li>Every fix comes with a test.</li>
        </ul>
      </div>
      <div>
        <h3>
          Notes<small>notes.md</small>
        </h3>
        <ul>
          <li>Goal: checkout in under a second.</li>
          <li>Cart and payment are done.</li>
          <li>Open: the day of delivery.</li>
        </ul>
      </div>
      <div>
        <h3>Issues</h3>
        <ul>
          <li>
            <Icon name="st-done" className="st-done" />
            <small>I-1</small>Ask for all stock at once
          </li>
          <li>
            <Icon name="st-done" className="st-done" />
            <small>I-2</small>Keep the payment session
          </li>
          <li>
            <Icon name="st-prog" className="st-prog" />
            <small>I-4</small>Show the delivery day earlier
          </li>
          <li>
            <Icon name="st-todo" className="st-todo" />
            <small>I-9</small>Checkout on a slow phone
          </li>
        </ul>
      </div>
    </div>
    <div className="knows">
      <Tile of="grok" />
      <div>
        <b>
          Slow phone <span>started just now</span>
        </b>
        <p>
          I take I-9. Cart and payment are done, so I start with the pictures, and I’ll ask you before I add a package.
        </p>
      </div>
    </div>
  </section>
)

const others = ["pi", "grok", "antigravity", "opencode"] as const

export const Limit = () => {
  const [next, setNext] = useState<(typeof others)[number]>("pi")

  return (
    <section className="pane" id="limit">
      <div className="beside">
        <div>
          <h2>One hits its limit. Another takes over.</h2>
          <p className="text">
            A running task can move to a different coding agent without losing its messages or changing its working
            folder.
          </p>
          <fieldset className="pick to" aria-label="Hand off to">
            <p>Hand off to</p>
            {others.map((each) => (
              <label key={each}>
                <input type="radio" name="to" checked={next === each} onChange={() => setNext(each)} />
                <Tile of={each} />
                <b>{programs[each].name}</b>
              </label>
            ))}
          </fieldset>
          <p className="run">
            <span>One command, from you or from an agent:</span>
            <code>vibest handoff ses_7f3a --harness {programs[next].id}</code>
          </p>
        </div>
        <div className="session">
          <header>
            <div>
              <Tile of={next} />
              <b>Payment</b>
              <em className="s-work">Working</em>
            </div>
            <Issue id="I-2" branch="fix/payment-session" status="prog" />
          </header>
          <ol>
            <li className="me">
              <p>Keep the payment session open between two orders.</p>
            </li>
            <li>
              <Tile of="claude" />
              <div>
                <b>Claude Code</b>
                <p>It stays open now. Two tests are left to write.</p>
              </div>
            </li>
            <li className="cut s-need">Usage limit reached</li>
            <li>
              <Tile of={next} />
              <div>
                <b>{programs[next].name}</b>
                <p>I have the task, the messages and the changes in the folder. I’ll write the two tests.</p>
              </div>
            </li>
          </ol>
        </div>
      </div>
    </section>
  )
}

export const Machines = () => (
  <section className="pane" id="machines">
    <div className="split">
      <h2>Put your other machines to work.</h2>
      <p className="text">
        In a Git project, agents can also run on your other machines. Close the window and the agents keep working.
      </p>
    </div>
    <div className="machines">
      <div>
        <h3>
          <Icon name="monitor" />
          This Mac
        </h3>
        <ul className="agents">
          <Agent harness="claude" name="Cart" issue="I-1" branch="fix/cart-stock" status="done" state="Idle" />
          <Agent harness="opencode" name="Checkout page" issue="I-3" branch="feat/progress" />
        </ul>
      </div>
      <div>
        <h3>
          <Icon name="server" />
          linux-box
        </h3>
        <ul className="agents">
          <Agent harness="opencode" name="Load test" issue="I-8" branch="test/ten-orders" />
          <Agent harness="pi" name="Speed test" issue="I-6" branch="test/checkout-speed" />
        </ul>
      </div>
      <div>
        <h3>
          <Icon name="monitor" />
          mac-mini
        </h3>
        <ul className="agents">
          <Agent harness="grok" name="Catalog" issue="I-7" branch="fix/catalog-cache" />
        </ul>
      </div>
    </div>
    <p className="run">
      <span>Add a machine once, then your agent can use it:</span>
      <code>vibest environment add linux-box --ssh me@linux-box</code>
    </p>
  </section>
)
