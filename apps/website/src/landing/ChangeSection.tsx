import { HarnessTile, WorkingStatus } from "./Sprite"

export const ChangeSection = () => (
  <section className="wrap change">
    <div className="head">
      <h2>You stop being the{"\u00a0"}messenger.</h2>
    </div>
    <div className="pane">
      <header>
        <h3>Today</h3>
        <h3>With Vibest</h3>
      </header>
      <ul>
        <li>
          <p className="today">One agent finds the cause. You copy its answer into the window of the next.</p>
          <p>It writes to the next agent itself, whichever coding agent that one runs.</p>
          <div className="proof">
            <article className="card come">
              <header>
                <HarnessTile who="pi" />
                <b>Speed test</b> <span>to Cart</span>
              </header>
              <p>Every item asks for the stock on its own.</p>
            </article>
          </div>
        </li>
        <li>
          <p className="today">
            An agent reaches its usage limit in the middle of a task. You start again in another one and explain it all.
          </p>
          <p>
            You or your agent hands the task to a different coding agent. It gets the messages so far and works in the
            same folder.
          </p>
          <div className="proof">
            <div className="mate">
              <span className="pairing">
                <HarnessTile who="claude" />
                <HarnessTile who="pi" />
              </span>
              <b>Payment</b>
              <WorkingStatus />
              <span>Claude Code before, Pi now</span>
            </div>
          </div>
        </li>
        <li>
          <p className="today">You tell every new session the same rules.</p>
          <p>The project keeps your rules, and every agent starts with them.</p>
          <div className="proof">
            <div className="card">
              <p>Ask me before you add a package.</p>
              <p>Prices are in cents.</p>
            </div>
          </div>
        </li>
        <li>
          <p className="today">Six terminals are open, and you look through them to find out who does what.</p>
          <p>One list shows each agent, its task and whether it is working.</p>
          <div className="proof">
            <ul>
              <li className="row">
                <HarnessTile who="claude" />
                <b>Cart</b>
                <WorkingStatus />
              </li>
              <li className="row">
                <HarnessTile who="opencode" />
                <b>Checkout page</b>
                <WorkingStatus />
              </li>
              <li className="row">
                <HarnessTile who="pi" />
                <b>Speed test</b>
                <em className="idle">Idle</em>
              </li>
            </ul>
          </div>
        </li>
      </ul>
    </div>
  </section>
)
