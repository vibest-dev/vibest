import { MakerMark, type HarnessId } from "./Sprite"

type HoodBlockSpec =
  | { readonly kind: "plain"; readonly gridArea: string }
  | { readonly kind: "agent"; readonly who: HarnessId; readonly gridArea: string }

const hoodBlocks: readonly HoodBlockSpec[] = [
  { kind: "plain", gridArea: "1 / 1" },
  { kind: "agent", who: "pi", gridArea: "1 / 2" },
  { kind: "agent", who: "claude", gridArea: "1 / 5" },
  { kind: "plain", gridArea: "1 / 6" },
  { kind: "plain", gridArea: "2 / 1" },
  { kind: "agent", who: "antigravity", gridArea: "2 / 2" },
  { kind: "plain", gridArea: "2 / 5" },
  { kind: "agent", who: "grok", gridArea: "2 / 6" },
  { kind: "agent", who: "claude", gridArea: "3 / 2" },
  { kind: "plain", gridArea: "3 / 3" },
  { kind: "agent", who: "antigravity", gridArea: "3 / 4" },
  { kind: "plain", gridArea: "3 / 5" },
  { kind: "plain", gridArea: "4 / 2" },
  { kind: "agent", who: "opencode", gridArea: "4 / 3" },
  { kind: "plain", gridArea: "4 / 4" },
  { kind: "plain", gridArea: "4 / 5" },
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
          {hoodBlocks.map((block) =>
            block.kind === "plain" ? (
              <div key={block.gridArea} className="block plain" data-state="on" style={{ gridArea: block.gridArea }} />
            ) : (
              <div
                key={block.gridArea}
                className="block"
                data-who={block.who}
                data-state="on"
                style={{ gridArea: block.gridArea }}
              >
                <MakerMark who={block.who} />
              </div>
            ),
          )}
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
