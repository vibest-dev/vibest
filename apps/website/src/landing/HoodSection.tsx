import { MakerMark, type HarnessId } from "./Sprite"

const hoodBlocks: readonly { readonly who: HarnessId; readonly gridArea: string }[] = [
  { who: "claude", gridArea: "1 / 1" },
  { who: "pi", gridArea: "1 / 2" },
  { who: "grok", gridArea: "1 / 5" },
  { who: "antigravity", gridArea: "1 / 6" },
  { who: "opencode", gridArea: "2 / 1" },
  { who: "antigravity", gridArea: "2 / 2" },
  { who: "claude", gridArea: "2 / 5" },
  { who: "pi", gridArea: "2 / 6" },
  { who: "grok", gridArea: "3 / 2" },
  { who: "claude", gridArea: "3 / 3" },
  { who: "pi", gridArea: "3 / 4" },
  { who: "opencode", gridArea: "3 / 5" },
  { who: "opencode", gridArea: "4 / 2" },
  { who: "antigravity", gridArea: "4 / 3" },
  { who: "grok", gridArea: "4 / 4" },
  { who: "claude", gridArea: "4 / 5" },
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
          {hoodBlocks.map((block) => (
            <div
              key={block.gridArea}
              className="block"
              data-who={block.who}
              data-state="on"
              style={{ gridArea: block.gridArea }}
            >
              <MakerMark who={block.who} />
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
