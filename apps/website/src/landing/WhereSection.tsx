import desktopDark from "./media/desktop-dark.webp"
import desktopLight from "./media/desktop-light.webp"
import herdrAgentsDark from "./media/herdr-agents-dark.webp"
import herdrAgentsLight from "./media/herdr-agents-light.webp"
import herdrAppDark from "./media/herdr-app-dark.webp"
import herdrAppLight from "./media/herdr-app-light.webp"

export const WhereSection = () => (
  <section className="wrap where">
    <div className="head">
      <h2>Use it in the terminal or in the Herdr{"\u00a0"}app.</h2>
    </div>
    <div className="terminal">
      <div>
        <h3>In the terminal</h3>
        <p>
          Run <code>vibest</code> in your project folder. Your coding agent opens right there, and you talk to it as you
          always do. It uses the same commands you can type yourself.
        </p>
      </div>
      <dl className="pane">
        <dt>
          <code>vibest</code>
        </dt>
        <dd>Start in this folder</dd>
        <dt>
          <code>vibest --continue</code>
        </dt>
        <dd>Open your last session again</dd>
        <dt>
          <code>vibest ls</code>
        </dt>
        <dd>See the agents, with their ids</dd>
        <dt>
          <code>vibest result ses_7f3a</code>
        </dt>
        <dd>Read what one has answered</dd>
        <dt>
          <code>vibest doctor</code>
        </dt>
        <dd>Find a problem and its fix</dd>
      </dl>
    </div>
    <div className="herdr">
      <div className="split">
        <h3>In the Herdr app</h3>
        <div>
          <p>
            The <a href="https://herdr.dev">Herdr app</a> is a desktop app for terminals and coding agents. If you use
            it, Vibest adds its layout to it: your projects on the left, the conversation with your agent in the middle,
            and the agents it started and the project’s issues on the right. Your own layout stays as it is.
          </p>
        </div>
      </div>
      <picture>
        <source media="(min-width:760px) and (prefers-color-scheme:dark)" srcSet={herdrAppDark} />
        <source media="(min-width:760px)" srcSet={herdrAppLight} />
        <source media="(prefers-color-scheme:dark)" srcSet={herdrAgentsDark} />
        <img
          className="shot"
          src={herdrAgentsLight}
          alt="Vibest in the Herdr app. Your projects are on the left. In the middle you have asked for a fast checkout, the agent has started six agents, and Cart has reported back. On the right are the six agents, each with its issue, its branch and its state."
        />
      </picture>
    </div>
    <div className="mac">
      <div className="pane">
        <div className="lead">
          <h3>On your Mac</h3>
          <p className="soon">Coming</p>
          <p>A desktop client of its own, with the conversation, the agents and the issues in one window.</p>
        </div>
        <picture>
          <source media="(prefers-color-scheme:dark)" srcSet={desktopDark} />
          <img
            src={desktopLight}
            alt="The desktop client. The project shop on the left, and a conversation in which you asked for a fast checkout and the agent has started others: Cart, and Payment, which is working."
          />
        </picture>
      </div>
    </div>
  </section>
)
