import type { HarnessId } from "./Sprite"

const hoodBlocks: readonly (readonly [HarnessId, string])[] = [
  ["pi", "1 / 1"],
  ["claude", "1 / 2"],
  ["claude", "1 / 5"],
  ["antigravity", "1 / 6"],
  ["opencode", "2 / 1"],
  ["grok", "2 / 2"],
  ["opencode", "2 / 5"],
  ["pi", "2 / 6"],
  ["antigravity", "3 / 2"],
  ["pi", "3 / 3"],
  ["grok", "3 / 4"],
  ["claude", "3 / 5"],
  ["grok", "4 / 2"],
  ["opencode", "4 / 3"],
  ["pi", "4 / 4"],
  ["antigravity", "4 / 5"],
]

export const HoodSection = () => (
  <section className="wrap hood">
    <div className="head">
      <h2>It runs the coding agents you already{"\u00a0"}have.</h2>
    </div>
    <div className="layers">
      <dl>
        <dt>Your coding agents, your sign-in</dt>
        <dd>
          Vibest starts the programs that are installed on your machine. You sign in to them, not to Vibest. The first
          start asks for a coding agent, not for an account.
        </dd>
        <dt>A real terminal for each</dt>
        <dd>Open any agent’s terminal, read along and type into it.</dd>
        <dt>A server on your machine</dt>
        <dd>
          <code>vibestd</code> keeps the sessions, messages and replies in a database on your machine. Restart it, and
          the messages that waited are still there.
        </dd>
        <dt>Work goes on without the window</dt>
        <dd>Close it, and the agents keep working.</dd>
      </dl>
      <figure>
        <div
          className="v"
          role="img"
          aria-label="A V of blocks. Each block is an agent in a terminal of its own. Between its arms lies your window. vibestd is the tip that holds them."
        >
          {hoodBlocks.map(([who, gridArea]) => (
            <div key={gridArea} className="block" data-who={who} data-state="on" style={{ gridArea }}>
              <svg aria-hidden="true">
                <use href={`#${who}`} />
              </svg>
            </div>
          ))}
          <div className="pane yours">
            <b>Your window</b>
            <span>Terminal or Herdr app</span>
          </div>
          <div className="tip">
            <b>vibestd</b>
          </div>
        </div>
        <figcaption>Each block is an agent in a terminal of its own.</figcaption>
      </figure>
    </div>
  </section>
)
