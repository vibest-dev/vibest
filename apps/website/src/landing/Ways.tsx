import { Fragment } from "react"

import { Copy } from "./Install"
import desktopDark from "./media/desktop-dark.webp"
import desktopLight from "./media/desktop-light.webp"
import phoneDark from "./media/phone-dark.webp"
import phoneLight from "./media/phone-light.webp"

const withAgent =
  "Read https://raw.githubusercontent.com/vibest-dev/vibest/main/docs/install-with-an-agent.md and follow it to install Vibest on this machine. Then tell me how to start using it."

const paths = [
  ["zsh", "echo 'export PATH=\"$HOME/.local/bin:$PATH\"' >> ~/.zshrc"],
  ["bash on Linux", "echo 'export PATH=\"$HOME/.local/bin:$PATH\"' >> ~/.bashrc"],
  ["bash on macOS", "echo 'export PATH=\"$HOME/.local/bin:$PATH\"' >> ~/.bash_profile"],
  ["fish", 'fish_add_path "$HOME/.local/bin"'],
] as const

export const Ways = () => (
  <>
    <section className="pane w7" id="terminal">
      <h3>In the terminal</h3>
      <p className="text">
        Run <code>vibest</code> in your project folder and talk to the agent that opens.
      </p>
      <div className="term">
        <p className="you">
          Use Vibest to start two agents that only read this project: one finds out how it is organised, the other how
          to get started with it. When both have reported back, give me a short summary.
        </p>
        <p>I’ll start two agents that only read this project.</p>
        <p className="cmd">
          {
            "$ vibest run --harness pi --title 'organised' -- 'Find out how this project is organised.' && vibest run --harness pi --title 'started' -- 'Find out how to get started with this project.'"
          }
        </p>
        <p>Both agents are reading the project.</p>
        <p className="from">
          Message from @General · organised
          <br />
          Message from @General · started
        </p>
        <p>
          Both agents read the project. One found a small shop with a README. The other said to start from that README.
        </p>
      </div>
      <details>
        <summary>
          If your terminal does not find <code>vibest</code> after the curl line, paste the line for your shell and open
          a new terminal
        </summary>
        <dl id="path">
          {paths.map(([shell, line]) => (
            <Fragment key={shell}>
              <dt>{shell}</dt>
              <dd>{line}</dd>
            </Fragment>
          ))}
        </dl>
      </details>
    </section>

    <section className="pane w5" id="herdr">
      <h3>In the Herdr app</h3>
      <p className="text">
        If you use the <a href="https://herdr.dev">Herdr app</a>, Vibest adds the window at the top of this page to it:
        your projects on the left, the conversation with your agent in the middle, and the agents it started and the
        project’s issues on the right.
      </p>
      <p className="text">Open a project there and paste this into your coding agent:</p>
      <p className="paste">{withAgent}</p>
      <Copy text={withAgent} />
    </section>

    <section className="pane w8" id="desktop">
      <div className="way">
        <h3>On your Mac</h3>
        <span className="soon">Coming</span>
      </div>
      <p className="text">
        A desktop client of its own, with the conversation, the agents and the issues in one window.
      </p>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcSet={desktopDark} />
        <img
          src={desktopLight}
          width="1446"
          height="468"
          loading="lazy"
          alt="The desktop client. The project shop with an agent at work on the left, and a conversation in which you answered where the delivery day should show."
        />
      </picture>
    </section>

    <section className="pane w4" id="phone">
      <div className="way">
        <h3>On your phone</h3>
        <span className="soon">Coming</span>
      </div>
      <p className="text">Answer an agent’s question while you are away from your desk.</p>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcSet={phoneDark} />
        <img
          src={phoneLight}
          width="450"
          height="777"
          loading="lazy"
          alt="The phone app. An agent asks where the pictures of the products should live and offers three answers."
        />
      </picture>
    </section>
  </>
)
