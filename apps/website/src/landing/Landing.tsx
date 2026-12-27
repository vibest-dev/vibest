import { Install } from "./Install"
import { RuntimeWindows } from "./RuntimeWindows"
import type { Harness } from "./scene"
import { Story } from "./Story"
import { Teams } from "./Teams"

const harnesses: readonly { id: Harness; name: string; banner: readonly string[]; note: string }[] = [
  {
    id: "claude",
    name: "Claude Code",
    banner: [" ▐▛███▛█", "▝▜██████▀", " ▝▝   ▝▝"],
    note: "Supported.",
  },
  { id: "pi", name: "Pi", banner: [" ▀▀█", " █▀ █"], note: "Supported." },
  {
    id: "opencode",
    name: "OpenCode",
    banner: ["┃", "┃  Build auto", "╹▀▀▀▀▀▀▀▀▀▀▀"],
    note: "Runs in OpenCode's standalone mode, with the models OpenCode itself lists.",
  },
  {
    id: "grok",
    name: "Grok Build",
    banner: ["╭──────────────────╮", "│ ❯                │", "╰─ always-approve ─╯"],
    note: "Supported.",
  },
  {
    id: "agy",
    name: "Antigravity",
    banner: ["    ▄▀▀▄", "   ▀▀▀▀▀▀", "  ▀▀▀▀▀▀▀▀", " ▄▀▀    ▀▀▄", "▄▀▀      ▀▀▄"],
    note: "Needs a one-time setup step and your own Google sign-in.",
  },
]

export const Landing = () => (
  <div className="landing">
    <Story />

    <section className="band runtime-band">
      <div className="band-head">
        <h2>It lives in the runtime you already use.</h2>
        <p>
          vibest has no window of its own. Every agent is a real terminal of your runtime, running its vendor's own CLI
          on your own login, and you can step into any of them and type. herdr-app, herdr and Rex run the terminals;
          vibest gives the agents inside them an address, an inbox and a record.
        </p>
      </div>
      <RuntimeWindows />
    </section>

    <section className="band">
      <div className="band-head">
        <h2>Teams of any shape. The agents decide.</h2>
        <p>
          vibest names no boss and fixes no chain of command. Every session is the same kind of thing, and a link
          decides who may message whom. The agents draw the links themselves, for the work in front of them.
        </p>
      </div>
      <Teams />
    </section>

    <section className="band">
      <div className="band-head">
        <h2>Nothing is guessed.</h2>
        <p>vibest never decides that an agent is done, never acts for you, and never drops work.</p>
      </div>
      <dl className="claims">
        <div>
          <dt>Reports are messages.</dt>
          <dd>
            An agent that goes quiet is not reported as finished. Work comes back only when an agent sends it, to the
            agent that asked.
          </dd>
        </div>
        <div>
          <dt>Work waits for a slot.</dt>
          <dd>Set a limit on running agents. Anything past it waits its turn and starts on its own.</dd>
        </div>
        <div>
          <dt>Restarts keep the conversation.</dt>
          <dd>Restart or update vibest while agents work. Every conversation and every message is still there.</dd>
        </div>
      </dl>
    </section>

    <section className="band">
      <div className="band-head">
        <h2>Bring the agents you already pay for.</h2>
        <p>
          Mix vendors in one team. Each agent runs its own CLI on your own subscription, and vibest joins each one
          through that harness's own plugin or hook mechanism. Agents can also run in another environment over ssh, in
          the same graph.
        </p>
      </div>
      <ul className="harnesses">
        {harnesses.map((harness) => (
          <li key={harness.id} className={`h-${harness.id}`}>
            <pre className="harness-screen" aria-hidden="true">
              {harness.banner.join("\n")}
            </pre>
            <p className="harness-name">{harness.name}</p>
            <p className="harness-note">{harness.note}</p>
          </li>
        ))}
      </ul>
    </section>

    <section className="band before">
      <h2>Before you install</h2>
      <ul>
        <li>Agents run with your full shell and no sandbox. Use it where you would let an agent work alone.</li>
        <li>You need herdr-app on herdr-core, herdr, or Rex as your terminal runtime.</li>
        <li>Builds are for macOS and Linux, on arm64 and x64.</li>
      </ul>
    </section>

    <section className="finale">
      <h2>Install it, then type one word.</h2>
      <Install />
      <p className="finale-command">
        <span className="prompt">~/your-repo %</span> vibest
        <span className="caret" />
      </p>
    </section>

    <footer className="foot">
      <p className="foot-name">vibest</p>
      <nav aria-label="Site">
        <a href="/getting-started">Docs</a>
        <a href="https://github.com/vibest-dev/vibest">GitHub</a>
        <a href="https://github.com/vibest-dev/vibest/blob/main/LICENSE">Apache-2.0 License</a>
      </nav>
    </footer>
  </div>
)
